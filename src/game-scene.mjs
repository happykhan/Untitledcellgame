import { swimInFluid, swimDesktop } from "./input/movement.mjs";
import { GENES, GENE_KEYS, WORLD_W, WORLD_H, getViewportSettings } from "./config.mjs";
import { NPC_PALS, getPlayerPalette } from "./rendering/palettes.mjs";
import createWorldView from "./rendering/create-world-view.mjs";
import { createWorldRenderState } from "./rendering/create-world-render-state.mjs";
import {
  canControlCell,
  getAbilityAvailability,
  getRunScore,
  getSwimmingSpeed,
  getEnergyDrain,
  findConjugationTarget,
  getUsefulGene,
  CONJUGATION_RANGE,
  CHASE_RANGE,
  BURST_ENERGY,
  burstTargets,
} from "./domain/game-rules.mjs";
import { loadScoreboard, saveRunScore } from "./domain/score-store.mjs";
import createHudState from "./ui/create-hud-state.mjs";
import { showInstructions, showGameOver } from "./ui/run-overlays.mjs";
import SwimInput from "./input/swim-input.mjs";
import SwimGuide from "./input/swim-guide.mjs";
import CellHUD from "./ui/cell-hud.mjs";

export default class GameScene extends Phaser.Scene {
  constructor() {
    super("Game");
  }

  create({ replay = false } = {}) {
    this.physics.world.setBounds(0, 0, WORLD_W, WORLD_H);
    this.cameras.main.setBounds(0, 0, WORLD_W, WORLD_H);

    this.foodGroup = this.physics.add.staticGroup();
    this._spawnFood(100, { x: WORLD_W / 2 + 110, y: WORLD_H / 2 - 170 });
    this.geneGroup = this.physics.add.staticGroup();
    this._spawnGenes(20);

    this.player = this.physics.add.image(WORLD_W / 2, WORLD_H / 2, "phys");
    this.player
      .setAlpha(0)
      .setCollideWorldBounds(true)
      .setBounce(0, 0)
      .setDamping(false)
      .setDrag(0)
      .setMaxVelocity(500)
      .setDepth(10);
    this.player.body.setCircle(16, -14, -14);

    this.donorRing = this.add.graphics().setDepth(18);
    this.offeredDonor = null;
    this.fxGfx = this.add.graphics().setDepth(20);

    this.npcCells = [];
    this.nextCellId = 0;
    this._spawnNPCs(18);

    this.predator = this.physics.add.image(
      Phaser.Math.Between(600, WORLD_W - 600),
      Phaser.Math.Between(600, WORLD_H - 600),
      "phys",
    );
    this.predator
      .setAlpha(0)
      .setCollideWorldBounds(true)
      .setBounce(0.8, 0.8)
      .setDamping(true)
      .setDrag(0.95)
      .setMaxVelocity(150)
      .setDepth(8);
    this.predator.body.setCircle(58, -56, -56);
    // Give the first feeding/transfer attempt room before predation becomes a threat.
    if (Math.hypot(this.predator.x - this.player.x, this.predator.y - this.player.y) < 600)
      this.predator.setPosition(WORLD_W / 2 - 800, WORLD_H / 2 - 600);

    this.daughters = [];

    this.cameras.main.startFollow(this.player, true, 0.08, 0.08);
    this.viewport = getViewportSettings(this.scale.width, this.scale.height);
    this.cameras.main.setZoom(this.viewport.zoom);
    const resize = (gameSize) => {
      this.viewport = getViewportSettings(gameSize.width, gameSize.height);
      this.cameras.main.setSize(gameSize.width, gameSize.height);
      this.cameras.main.setZoom(this.viewport.zoom);
      this.cameras.main.centerOn(this.player.x, this.player.y);
      this.swimInput?.reset();
      this.swimInput?.guide.clear();
      this.worldView?.resize(gameSize.width, gameSize.height);
    };
    this.scale.on("resize", resize);
    this.events.once("shutdown", () => this.scale.off("resize", resize));

    this.physics.add.overlap(this.player, this.foodGroup, this._eatFood, null, this);
    this.physics.add.overlap(this.player, this.geneGroup, this._collectGene, null, this);
    this.physics.add.overlap(this.player, this.predator, this._engulf, null, this);

    this.energy = 100;
    this.activeGenes = new Set();
    this.alive = true;
    this.fissioning = false;
    this.engulfing = false;
    this.dying = false;
    this.dyingPulse = false;
    this.playerAlpha = 1.0;
    this.temp = 37;
    this.targetTemp = 37;
    this.tempTimer = 0;
    this.tempInterval = 15000;
    this.flagPhase = 0;
    this.flagSpeed = 0;
    this.tumbling = false;
    this.tumbleAngle = 0;
    this.tumbleTimer = 0;
    this.bacterioTimer = 0;
    this.conjTarget = null;
    this.conjTimer = 0;
    this.conjDuration = 1800;
    this.elapsedMs = 0;
    this.paused = false;
    this.roundOver = false;
    this.nextHudUpdate = 0;
    this.closeOverlay = null;
    this.killCount = 0;
    this.turnRate = 0;
    this.desktopSteering = false;
    this.tumbleDirection = 1;
    this.thrustAngle = -Math.PI / 2; // initially pointing up
    this.fissionScale = { x: 1, y: 1 };
    this.fissionProgress = 0;
    this.feedGlow = 0;
    this.divisionCount = 0;
    this.showingInstructions = true;

    // Ocean current — slow drift that shifts direction over time
    this.current = {
      angle: Math.random() * Math.PI * 2,
      speed: 12,
      changeTimer: 0,
      changeInterval: 18000,
      targetAngle: Math.random() * Math.PI * 2,
    };
    this.worldView = createWorldView({
      add: this.add,
      camera: this.cameras.main,
      width: this.scale.width,
      height: this.scale.height,
      force2D: new URLSearchParams(window.location.search).get("renderer") === "2d",
      onModeChange: (mode) => {
        for (const pickup of [...this.foodGroup.getChildren(), ...this.geneGroup.getChildren()])
          pickup.setVisible(mode === "2d");
      },
    });
    const drawWorld = () => {
      this.worldView.draw();
      const camera = this.cameras.main;
      this.hud.positionBearing(
        (this.player.x - camera.worldView.x) * camera.zoom,
        (this.player.y - camera.worldView.y) * camera.zoom,
      );
    };
    this.events.on("render", drawWorld);
    this.worldView.update(this.viewport, createWorldRenderState(this), 0);
    this._createHUD();
    this._setupKeyboard();
    this._setupTouch();
    this.motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.lastRejected = null;
    this.inherited = new Set();
    if (replay) this.showingInstructions = false;
    else this._showInstructions();
    const onVisibility = () => {
      if (document.hidden && this.alive && !this.showingInstructions && !this.paused) this._togglePause();
    };
    document.addEventListener("visibilitychange", onVisibility);
    this.events.once("shutdown", () => {
      document.removeEventListener("visibilitychange", onVisibility);
      this.closeOverlay?.();
      this.swimInput.destroy();
      this.hud.destroy();
      this.events.off("render", drawWorld);
      this.worldView.destroy();
    });
  }

  update(time, delta) {
    if (this.showingInstructions || this.paused || this.roundOver) return;
    const frameDelta = Math.min(delta, 50);
    const dt = frameDelta / 1000;
    if (this.alive && !this.dying) {
      this.elapsedMs += delta;
      if (!this.fissioning) {
        this._updateTemp(dt);
        this._updateEnergy(dt);
        if (this.alive) this._handleMovement(frameDelta, dt);
      }
      if (this.alive) this._updateWorld(frameDelta, dt);
    }
    this.feedGlow = Math.max(0, this.feedGlow - dt * 2);
    this.worldView.update(this.viewport, createWorldRenderState(this), delta);
    this.flagPhase += ((0.12 + this.flagSpeed * 0.18) * frameDelta) / 16.667;
    this.swimInput.draw();
    this._updateHUD(time);
    if (!this.alive) return;
    this.donorRing.clear();
    const donor = this.conjTarget || this.offeredDonor;
    if (donor?.active) {
      this.donorRing.lineStyle(2 / this.viewport.zoom, 0xbcefd8, 0.9);
      this.donorRing.strokeCircle(donor.x, donor.y, 34 * this.viewport.cellScale + 8);
    }
  }

  _updateWorld(delta, dt) {
    this._updatePredator(delta);
    this._updateDaughters(delta);
    this._updateNPCs(delta);
    this._updateConjugation(delta);
    this.bacterioTimer = Math.max(0, this.bacterioTimer - delta);
    this.current.changeTimer += delta;
    if (this.current.changeTimer >= this.current.changeInterval) {
      this.current.changeTimer = 0;
      this.current.targetAngle = Math.random() * Math.PI * 2;
    }
    this.current.angle += (this.current.targetAngle - this.current.angle) * 0.0008 * delta;
    if (!this.fissioning) {
      if (Phaser.Input.Keyboard.JustDown(this.wasd.fiss)) this._triggerFission();
      if (Phaser.Input.Keyboard.JustDown(this.wasd.bact)) this._fireBacteriocin();
      if (Phaser.Input.Keyboard.JustDown(this.wasd.conj)) this._startConjugation();
    }
    if (this.foodGroup.getLength() < 30) this._spawnFood(20);
  }

  _updateTemp(dt) {
    this.tempTimer += dt * 1000;
    if (this.tempTimer >= this.tempInterval) {
      this.tempTimer = 0;
      const r = Math.random();
      this.targetTemp = r < 0.33 ? Phaser.Math.Between(55, 70) : r < 0.66 ? Phaser.Math.Between(10, 20) : 37;
    }
    const previousStress = this.temp > 42 ? "hot" : this.temp < 30 ? "cold" : "normal";
    this.temp += (this.targetTemp - this.temp) * dt * 0.3;
    const stress = this.temp > 42 ? "hot" : this.temp < 30 ? "cold" : "normal";
    if (stress !== previousStress && stress !== "normal") {
      const protectedCell = this.activeGenes.has(stress === "hot" ? "HSP" : "CSP");
      this.hud.notify(
        protectedCell
          ? "Your tolerance trait halves this temperature stress cost"
          : "Temperature stress: energy drains faster. Seek a tolerance trait.",
        this.time.now,
      );
    }
  }

  _updateEnergy(dt) {
    const drain = getEnergyDrain(
      this.activeGenes,
      this.temp,
      Math.hypot(this.player.body.velocity.x, this.player.body.velocity.y),
    );
    this.energy -= drain * dt;

    if (this.energy < 30 && !this.dyingPulse) {
      this.dyingPulse = true;
      this._pulseLow();
    }
    if (this.energy <= 0) {
      this.energy = 0;
      this._implode();
    }
  }

  _pulseLow() {
    if (!this.alive || this.dying || !this.dyingPulse) return;
    if (this.motionPreference?.matches) {
      this.playerAlpha = 1;
      return;
    }
    this.playerAlpha = this.playerAlpha > 0.6 ? 0.35 : 1.0;
    this.time.delayedCall(220, () => this._pulseLow());
  }

  _handleMovement(delta, dt) {
    const baseSpeed = getSwimmingSpeed(this.activeGenes);

    const direction = this._swimDirection();
    if (Phaser.Input.Keyboard.JustDown(this.cursors.space)) this._tumble(direction);
    if (this.tumbling) {
      this.tumbleTimer -= delta;
      if (this.tumbleTimer <= 0) this.tumbling = false;
    }

    const swim = this.desktopSteering ? swimDesktop : swimInFluid;
    const motion = swim({
      heading: this.player.rotation - Math.PI / 2,
      turnRate: this.turnRate,
      velocity: this.player.body.velocity,
      direction,
      speed: baseSpeed,
      current: {
        x: Math.cos(this.current.angle) * this.current.speed,
        y: Math.sin(this.current.angle) * this.current.speed,
      },
      dt,
      tumbling: this.tumbling,
      tumbleDirection: this.tumbleDirection,
    });
    this.turnRate = motion.turnRate;
    this.thrustAngle = motion.heading;
    this.player.rotation = motion.heading + Math.PI / 2;
    this.player.body.setAcceleration(0, 0);
    this.player.body.setVelocity(motion.velocity.x, motion.velocity.y);
    this.flagSpeed = motion.activity;
  }

  _eatFood(player, food) {
    if (!food.active || this.fissioning || this.dying || !this.alive) return;
    const particle = this.add.image(food.x, food.y, "food").setDepth(19);
    const origin = { x: food.x, y: food.y, progress: 0 };
    food.destroy();
    this.energy = Math.min(200, this.energy + 22);
    if (this.energy > 30) {
      this.dyingPulse = false;
      this.playerAlpha = 1;
    }
    this.feedGlow = 1;
    this.tweens.add({
      targets: origin,
      progress: 1,
      duration: 260,
      ease: "Cubic.easeIn",
      onUpdate: () => {
        particle.setPosition(
          Phaser.Math.Linear(origin.x, player.x, origin.progress),
          Phaser.Math.Linear(origin.y, player.y, origin.progress),
        );
        particle.setScale(1 - origin.progress * 0.85).setAlpha(1 - origin.progress * 0.5);
      },
      onComplete: () => particle.destroy(),
    });
  }

  _collectGene(player, pick) {
    if (!pick.active) return;
    const key = pick.getData("geneKey");
    if (this.activeGenes.size >= 3 || this.activeGenes.has(key)) {
      if (this.lastRejected?.key !== key || this.time.now - this.lastRejected.time > 4000) {
        this.lastRejected = { key, time: this.time.now };
        this.hud.notify(
          this.activeGenes.has(key)
            ? "Already carrying " + GENES[key].desc
            : "All three trait slots are full",
          this.time.now,
        );
      }
      return;
    }
    pick.destroy();
    this.activeGenes.add(key);
    this.hud.notify("DNA uptake (transformation): " + GENES[key].effect, this.time.now);
    if (this.dyingPulse && this.energy > 30) {
      this.dyingPulse = false;
      this.playerAlpha = 1.0;
    }
    const gc = GENES[key].color;
    this.cameras.main.flash(180, (gc >> 16) & 0xff, (gc >> 8) & 0xff, gc & 0xff, true);
  }

  _spawnNPCs(n) {
    for (let i = 0; i < n; i++) {
      const x = Phaser.Math.Between(300, WORLD_W - 300);
      const y = Phaser.Math.Between(300, WORLD_H - 300);
      const npc = this.physics.add.image(x, y, "phys");
      npc.renderId = ++this.nextCellId;
      npc
        .setAlpha(0)
        .setCollideWorldBounds(true)
        .setBounce(1, 1)
        .setDamping(true)
        .setDrag(0.93)
        .setMaxVelocity(140)
        .setDepth(10);
      npc.body.setCircle(16, -14, -14);
      npc.hp = 2;
      npc.genes = new Set();
      npc.palette = NPC_PALS[i % 4];
      npc.shape = ["rod", "coccus", "vibrio", "filament", "short"][i % 5];
      const shuffled = Phaser.Utils.Array.Shuffle([...GENE_KEYS]);
      npc.genes.add(shuffled[0]);
      if (Math.random() < 0.5) npc.genes.add(shuffled[1]);
      npc.wanderDir = Math.random() * Math.PI * 2;
      npc.wanderTimer = 0;
      npc.flagPhase = Math.random() * Math.PI * 2;
      npc.angle = 0;
      if (i === 0) {
        npc.setPosition(WORLD_W / 2 + 80, WORLD_H / 2 - 80);
        npc.genes = new Set(["FLAGELLUM"]);
      }
      this.npcCells.push(npc);
      this.physics.add.overlap(npc, this.foodGroup, (_cell, food) => {
        if (food.active) food.destroy();
      });
      this.physics.add.overlap(this.player, npc, () => this._collideNPC(npc), null, this);
    }
  }

  _updateNPCs(delta) {
    for (let i = this.npcCells.length - 1; i >= 0; i--) {
      const npc = this.npcCells[i];
      if (!npc.active) {
        this.npcCells.splice(i, 1);
        continue;
      }
      npc.wanderTimer -= delta;
      if (npc.wanderTimer <= 0) {
        npc.wanderDir += (Math.random() - 0.5) * 1.2;
        npc.wanderTimer = 1000 + Math.random() * 2000;
      }
      this._swimNeighbour(npc, 70, delta / 1000);
      npc.flagPhase += (0.09 * delta) / 16.667;
    }
  }

  _swimNeighbour(cell, speed, dt) {
    const motion = swimInFluid({
      heading: cell.rotation - Math.PI / 2,
      turnRate: cell.turnRate || 0,
      velocity: cell.body.velocity,
      direction:
        this.conjTarget === cell
          ? { x: 0, y: 0 }
          : { x: Math.cos(cell.wanderDir), y: Math.sin(cell.wanderDir) },
      speed: speed * (cell.genes.has("FLAGELLUM") ? 1.4 : 1),
      current: {
        x: Math.cos(this.current.angle) * this.current.speed,
        y: Math.sin(this.current.angle) * this.current.speed,
      },
      dt,
    });
    cell.turnRate = motion.turnRate;
    cell.rotation = motion.heading + Math.PI / 2;
    cell.body.setVelocity(motion.velocity.x, motion.velocity.y);
  }

  _collideNPC(npc) {
    if (!npc || !npc.active || this.daughters.includes(npc)) return;
    if (this.time.now < (npc.nextContactAt || 0)) return;
    npc.nextContactAt = this.time.now + 700;
    if (Math.hypot(this.player.body.velocity.x, this.player.body.velocity.y) < 200) return;
    npc.hp--;
    if (npc.hp <= 0) this._killCell(npc);
  }

  _killCell(cell) {
    if (!cell || !cell.active) return;
    const cx = cell.x,
      cy = cell.y;
    if (cell.genes) {
      cell.genes.forEach((key) => {
        const gx = cx + Phaser.Math.Between(-28, 28);
        const gy = cy + Phaser.Math.Between(-28, 28);
        const g = this.geneGroup
          .create(gx, gy, "gene_" + key)
          .setVisible(this.worldView?.mode !== "3d")
          .setDepth(6)
          .setTint(GENES[key].color);
        g.setData("geneKey", key);
        this.tweens.add({
          targets: g,
          y: gy - 6,
          duration: 1400 + Math.random() * 400,
          yoyo: true,
          repeat: -1,
          ease: "Sine.easeInOut",
        });
      });
    }
    this.killCount++;
    const flash = this.add.graphics().setDepth(22);
    flash.lineStyle(3, 0xffffff, 0.8);
    flash.strokeCircle(cx, cy, 22);
    this.tweens.add({
      targets: flash,
      alpha: 0,
      scaleX: 2.5,
      scaleY: 2.5,
      duration: 350,
      onComplete: () => flash.destroy(),
    });
    cell.destroy();
  }

  _fireBacteriocin() {
    if (!getAbilityAvailability(this, null).burst) return;
    const { range, targets } = burstTargets(this);
    if (!targets.length) {
      this.hud.notify("No rivals in range · energy kept", this.time.now);
      return;
    }
    this.energy -= BURST_ENERGY;
    this.bacterioTimer = 5000;

    const px = this.player.x,
      py = this.player.y;
    const ring = this.add.graphics().setDepth(18).setPosition(px, py);
    ring.lineStyle(3, 0xff44aa, 1.0);
    ring.strokeCircle(0, 0, 10);
    this.tweens.add({
      targets: ring,
      scaleX: range / 10,
      scaleY: range / 10,
      alpha: 0,
      duration: 440,
      ease: "Power2",
      onComplete: () => ring.destroy(),
    });
    this.hud.notify(
      "Burst hit " +
        targets.length +
        (targets.length === 1 ? " rival" : " rivals") +
        " · −" +
        BURST_ENERGY +
        " energy",
      this.time.now,
    );
    targets.forEach((c) => this._killCell(c));
  }

  _startConjugation() {
    if (!this.offeredDonor) return;
    const target = findConjugationTarget(this.player, [this.offeredDonor], this.activeGenes);
    if (!target) {
      this.hud.notify("Donor moved away · get closer and try again", this.time.now);
      return;
    }
    if (!getAbilityAvailability(this, target).conjugate) return;
    this.offeredDonor = null;
    this.conjTarget = target;
    this.conjTimer = 0;
    this.hud.notify("Stay close while you copy DNA", this.time.now);
  }

  _updateConjugation(delta) {
    if (!this.conjTarget) return;
    if (
      !this.conjTarget.active ||
      Math.hypot(this.player.x - this.conjTarget.x, this.player.y - this.conjTarget.y) >= CONJUGATION_RANGE
    ) {
      this.hud.notify(
        this.conjTarget.active
          ? "Too far away · move closer and try again"
          : "Donor lost · find another cell",
        this.time.now,
      );
      this.conjTarget = null;
      this.fxGfx.clear();
      return;
    }
    this.conjTimer += delta;
    const t = this.conjTimer / this.conjDuration;

    this.fxGfx.clear();
    this.fxGfx.lineStyle(
      2,
      0xffff55,
      this.motionPreference?.matches ? 0.85 : 0.4 + Math.sin(t * Math.PI * 6) * 0.4,
    );
    this.fxGfx.lineBetween(this.player.x, this.player.y, this.conjTarget.x, this.conjTarget.y);

    if (this.conjTimer >= this.conjDuration) {
      this.fxGfx.clear();
      const geneArr = [...this.conjTarget.genes].filter((key) => !this.activeGenes.has(key));
      if (geneArr.length > 0 && this.activeGenes.size < 3) {
        const key = getUsefulGene(this.conjTarget, this.activeGenes);
        if (!this.activeGenes.has(key)) {
          this.activeGenes.add(key);
          this.hud.notify("Gene copied: " + GENES[key].effect + ". The donor keeps its copy.", this.time.now);
          if (!this.motionPreference?.matches) this.playerAlpha = 0.4;
          this.time.delayedCall(150, () => {
            this.playerAlpha = 1.0;
          });
        }
      } else
        this.hud.notify(
          geneArr.length ? "All three trait slots are full" : "No new traits to copy",
          this.time.now,
        );
      this.conjTarget = null;
    }
  }

  _updatePredator(delta) {
    const dist = Phaser.Math.Distance.Between(this.player.x, this.player.y, this.predator.x, this.predator.y);
    if (this.engulfing) {
      this.predator.body.setVelocity(0, 0);
    } else if (dist < CHASE_RANGE) {
      this.physics.moveToObject(this.predator, this.player, 130);
    } else {
      if (!this.predator.wanderTimer || this.predator.wanderTimer <= 0) {
        const a = Math.random() * Math.PI * 2;
        this.predator.body.setVelocity(Math.cos(a) * 45, Math.sin(a) * 45);
        this.predator.wanderTimer = 2000 + Math.random() * 3000;
      }
      this.predator.wanderTimer -= delta;
    }
  }

  _engulf() {
    if (this.engulfing || this.fissioning || this.dying) return;
    if (this.time.now < (this.predator.safeUntil || 0)) return;
    this.engulfing = true;
    this.hud.notify(
      this.activeGenes.has("MEMBRANE")
        ? "Protective envelope: time to swim clear"
        : "Predator contact: swim clear now",
      this.time.now,
    );
    const resist = this.activeGenes.has("MEMBRANE");
    // Allow a reaction and an axial U-turn before the final escape check.
    let pulseCount = resist ? 9 : 6;
    const doPulse = () => {
      if (Math.hypot(this.player.x - this.predator.x, this.player.y - this.predator.y) > 88) {
        this.engulfing = false;
        this.playerAlpha = 1;
        this.predator.safeUntil = this.time.now + 1200;
        this.hud.notify("Escaped predation", this.time.now);
        return;
      }
      if (pulseCount-- <= 0 || !this.alive) {
        if (this.alive) this._lyse("LYSED BY PREDATOR");
        return;
      }
      if (!this.motionPreference?.matches) this.playerAlpha = 0.2;
      this.time.delayedCall(120, () => {
        this.playerAlpha = 1.0;
        this.time.delayedCall(120, doPulse);
      });
    };
    doPulse();
  }

  _lyse(reason) {
    if (!this.alive || this.dying) return;
    this.alive = false;
    this.dying = true;
    this.player.body.setVelocity(0, 0).setAcceleration(0, 0);
    const px = this.player.x,
      py = this.player.y;
    const color = getPlayerPalette(this.activeGenes).outer;
    this.playerAlpha = 0;

    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const frag = this.add.graphics().setDepth(22).setPosition(px, py);
      const fa = a + (Math.random() - 0.5) * 0.5;
      frag.lineStyle(2, color, 0.9);
      frag.beginPath();
      frag.arc(0, 0, 14 + Math.random() * 10, fa, fa + 0.7, false);
      frag.strokePath();
      frag.fillStyle(color, 0.55);
      frag.fillCircle(Math.cos(fa) * 8, Math.sin(fa) * 8, 2);
      const dist2 = 65 + Math.random() * 40;
      this.tweens.add({
        targets: frag,
        x: px + Math.cos(a) * dist2,
        y: py + Math.sin(a) * dist2,
        alpha: 0,
        duration: 680 + Math.random() * 250,
        ease: "Power2",
        onComplete: () => frag.destroy(),
      });
    }
    this.time.delayedCall(800, () => this._showGameOver(reason));
  }

  _implode() {
    if (!this.alive || this.dying) return;
    this.alive = false;
    this.dying = true;
    this.player.body.setVelocity(0, 0).setAcceleration(0, 0);
    const px = this.player.x,
      py = this.player.y;
    const color = getPlayerPalette(this.activeGenes).outer;

    this.fissionScale = { x: 1, y: 1 };
    this.time.addEvent({
      delay: 40,
      repeat: 14,
      callback: () => {
        this.fissionScale.x = Math.max(0, this.fissionScale.x - 0.07);
        this.fissionScale.y = Math.max(0, this.fissionScale.y - 0.07);
      },
    });

    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const frag = this.add.graphics().setDepth(22);
      frag.fillStyle(color, 0.75);
      frag.fillCircle(0, 0, 3);
      frag.setPosition(px + Math.cos(a) * 55, py + Math.sin(a) * 55);
      this.tweens.add({
        targets: frag,
        x: px,
        y: py,
        alpha: 0,
        duration: 500,
        ease: "Power2",
        onComplete: () => frag.destroy(),
      });
    }
    this.time.delayedCall(740, () => this._showGameOver("ENERGY DEPLETED"));
  }

  _triggerFission() {
    if (!getAbilityAvailability(this, null).divide) return;
    this.swimInput.reset();
    this.fissioning = true;
    this.fissionProgress = 0;
    this.conjTarget = null;
    this.fxGfx.clear();
    this.player.body.setVelocity(0, 0).setAcceleration(0, 0);
    this.tweens.add({
      targets: this,
      fissionProgress: 1,
      duration: 1200,
      ease: "Sine.easeInOut",
      onComplete: () => this._completeFission(),
    });
  }

  _completeFission() {
    const axis = this.player.rotation - Math.PI / 2;
    const dx = -Math.cos(axis) * 46 * this.viewport.cellScale,
      dy = -Math.sin(axis) * 46 * this.viewport.cellScale;
    this.player.setPosition(
      Phaser.Math.Clamp(this.player.x - dx, 20, WORLD_W - 20),
      Phaser.Math.Clamp(this.player.y - dy, 20, WORLD_H - 20),
    );
    const d = this.physics.add.image(
      Phaser.Math.Clamp(this.player.x + dx * 2, 20, WORLD_W - 20),
      Phaser.Math.Clamp(this.player.y + dy * 2, 20, WORLD_H - 20),
      "phys",
    );
    d.setAlpha(0)
      .setCollideWorldBounds(true)
      .setBounce(1, 1)
      .setDamping(true)
      .setDrag(0.93)
      .setMaxVelocity(200)
      .setDepth(10);
    d.body.setCircle(16, -14, -14);
    d.renderId = ++this.nextCellId;
    d.hp = 3;
    d.genes = new Set(this.activeGenes);
    d.wanderDir = axis + Math.PI;
    d.wanderTimer = 1000;
    d.flagPhase = 0;
    d.angle = Phaser.Math.RadToDeg(this.player.rotation);
    this.daughters.push(d);
    this.physics.add.overlap(d, this.foodGroup, (_cell, food) => {
      if (food.active) food.destroy();
    });

    const a = Math.atan2(dy, dx);
    d.body.setVelocity(Math.cos(a) * 120, Math.sin(a) * 120);
    this.player.body.setVelocity(-Math.cos(a) * 80, -Math.sin(a) * 80);
    this.physics.add.overlap(this.player, d, () => this._collideNPC(d), null, this);

    this.divisionCount++;
    this.inherited = new Set(d.genes);
    this.hud.notify(
      d.genes.size
        ? "Division complete · both cells kept your traits"
        : "Division complete · one new descendant",
      this.time.now,
    );
    this.feedGlow = 1;
    this.fissionScale = { x: 1, y: 0.75 };
    this.tweens.add({ targets: this.fissionScale, y: 1, duration: 450, ease: "Sine.easeOut" });
    this.energy = Math.max(50, this.energy / 2);
    this.dyingPulse = false;
    this.playerAlpha = 1.0;
    this.fissioning = false;
  }

  _updateDaughters(delta) {
    for (let i = this.daughters.length - 1; i >= 0; i--) {
      const d = this.daughters[i];
      if (!d.active) {
        this.daughters.splice(i, 1);
        continue;
      }
      d.wanderTimer -= delta;
      if (d.wanderTimer <= 0) {
        d.wanderDir += (Math.random() - 0.5) * 1.5;
        d.wanderTimer = 900 + Math.random() * 1500;
      }
      this._swimNeighbour(d, 80, delta / 1000);
      d.flagPhase += (0.1 * delta) / 16.667;
    }
  }

  _createHUD() {
    this.hud = new CellHUD({
      onDivide: () => this._triggerFission(),
      onBurst: () => this._fireBacteriocin(),
      onConjugate: () => this._startConjugation(),
      onTumble: () => this._tumble(),
      onTogglePause: () => this._togglePause(),
    });
  }

  _updateHUD(time) {
    if (time < this.nextHudUpdate) return;
    this.nextHudUpdate = time + 100;
    const state = createHudState(this);
    this.offeredDonor = state.offeredDonor;
    this.hud.update(state, time);
  }

  _togglePause() {
    if (!this.alive || this.dying || this.showingInstructions) return;
    this.paused = !this.paused;
    this.swimInput.reset();
    this.input.keyboard.resetKeys();
    this.hud.setPaused(this.paused, this.activeGenes);
    if (this.paused) this.scene.pause();
    else this.scene.resume();
  }

  _swimDirection() {
    const pointer = this.swimInput.vector;
    const gesture = this.swimInput.gesture;
    if (gesture && !gesture.mouse) {
      this.desktopSteering = false;
      return pointer;
    }
    const held = (key) => Number(this.cursors[key].isDown || this.wasd[key].isDown);
    const x = held("right") - held("left");
    const y = held("down") - held("up");
    const length = Math.hypot(x, y);
    if (length || gesture) this.desktopSteering = true;
    return length ? { x: x / length, y: y / length } : pointer;
  }

  _tumble(direction = this._swimDirection()) {
    if (!getAbilityAvailability(this, null).tumble) return;
    this.tumbling = true;
    this.tumbleTimer = 400;
    const desired = Math.atan2(direction.y, direction.x);
    const difference = Math.atan2(Math.sin(desired - this.thrustAngle), Math.cos(desired - this.thrustAngle));
    this.tumbleDirection = Math.hypot(direction.x, direction.y) > 0 ? Math.sign(difference) || 1 : 1;
    this.player.body.setAcceleration(0, 0);
  }

  _setupTouch() {
    this.swimInput = new SwimInput({
      input: this.game.canvas,
      guide: new SwimGuide(),
      getCellPosition: () => {
        const camera = this.cameras.main;
        return {
          x: (this.player.x - camera.worldView.x) * camera.zoom,
          y: (this.player.y - camera.worldView.y) * camera.zoom,
        };
      },
      canSwim: () => canControlCell(this),
    });
  }

  _setupKeyboard() {
    this.input.keyboard.enableGlobalCapture();
    this.cursors = this.input.keyboard.createCursorKeys();
    this.wasd = this.input.keyboard.addKeys({
      up: Phaser.Input.Keyboard.KeyCodes.W,
      down: Phaser.Input.Keyboard.KeyCodes.S,
      left: Phaser.Input.Keyboard.KeyCodes.A,
      right: Phaser.Input.Keyboard.KeyCodes.D,
      fiss: Phaser.Input.Keyboard.KeyCodes.F,
      bact: Phaser.Input.Keyboard.KeyCodes.B,
      conj: Phaser.Input.Keyboard.KeyCodes.C,
    });
  }

  _spawnFood(n, firstPatch) {
    let patch = firstPatch;
    for (let i = 0; i < n; i++) {
      if (i % 12 === 0 && (i > 0 || !patch)) {
        patch = { x: Phaser.Math.Between(150, WORLD_W - 150), y: Phaser.Math.Between(150, WORLD_H - 150) };
      }
      const angle = Math.random() * Math.PI * 2,
        radius = Math.sqrt(Math.random()) * 150;
      this.foodGroup
        .create(
          Phaser.Math.Clamp(patch.x + Math.cos(angle) * radius, 40, WORLD_W - 40),
          Phaser.Math.Clamp(patch.y + Math.sin(angle) * radius, 40, WORLD_H - 40),
          "food",
        )
        .setDepth(5)
        .setVisible(this.worldView?.mode !== "3d")
        .setScale(0.75 + Math.random() * 0.3);
    }
  }

  _spawnGenes(n) {
    for (let i = 0; i < n; i++) {
      const key = GENE_KEYS[i % GENE_KEYS.length];
      const x = Phaser.Math.Between(80, WORLD_W - 80),
        y = Phaser.Math.Between(80, WORLD_H - 80);
      const g = this.geneGroup
        .create(x, y, "gene_" + key)
        .setDepth(6)
        .setVisible(this.worldView?.mode !== "3d")
        .setTint(GENES[key].color);
      g.setData("geneKey", key);
      this.tweens.add({
        targets: g,
        y: y - 7,
        duration: 1500 + Math.random() * 500,
        yoyo: true,
        repeat: -1,
        ease: "Sine.easeInOut",
      });
    }
  }

  _showInstructions() {
    this.showingInstructions = true;
    this.physics.pause();
    this.hud.root.hidden = true;
    this.closeOverlay = showInstructions({
      onStart: () => {
        this.showingInstructions = false;
        this.physics.resume();
        this.hud.root.hidden = false;
      },
    });
  }

  _showGameOver(reason) {
    this.roundOver = true;
    // Gameplay keys must not prevent normal typing in the native name field.
    this.input.keyboard.disableGlobalCapture();
    this.input.keyboard.resetKeys();
    this.swimInput.reset();
    this.hud.root.hidden = true;
    const elapsed = Math.floor(this.elapsedMs / 1000);
    const score = getRunScore(this.elapsedMs, this.divisionCount);
    this.closeOverlay?.();
    const { lastName } = loadScoreboard();
    const result = {
      id: globalThis.crypto?.randomUUID?.() ?? Date.now() + "-" + Math.random(),
      name: lastName || "ANON",
      score,
      elapsed,
      kills: this.killCount,
      divisions: this.divisionCount,
      date: Date.now(),
    };
    const saved = saveRunScore(result);
    this.closeOverlay = showGameOver({
      reason,
      elapsed,
      divisions: this.divisionCount,
      score,
      lastName,
      saved,
      scores: loadScoreboard().scores,
      runId: result.id,
      inherited: [...(this.inherited || [])].map((key) => GENES[key].desc),
      rename: (name) => saveRunScore({ ...result, name }),
      onPlayAgain: () => this.scene.restart({ replay: true }),
    });
  }
}
