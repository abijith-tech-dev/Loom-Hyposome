(() => {
  'use strict';

  // =========================================================================
  // Level Definitions
  // =========================================================================
  const LEVELS = [
    {
      id: 1,
      name: 'Level 1: Tapestry Loft Calibration',
      badge: 'INTRODUCTORY LOFT',
      shaftCount: 3,
      maxElev: 6,
      startShaft: 0,
      startElev: 0,
      startBudget: 5,
      exactRefund: 2,
      targets: [4, 3, 5],
      warpThreads: [], // No active tangled warp threads in Level 1
      hint: 'Boil (+2) & Vent (-1) to land exact matches on each shaft. Exact matches refund +2 steps!'
    },
    {
      id: 2,
      name: 'Level 2: Tangled Warp Finale',
      badge: 'HIGH-PRESSURE FINALE',
      shaftCount: 4,
      maxElev: 7,
      startShaft: 0,
      startElev: 0,
      startBudget: 6,
      exactRefund: 2,
      targets: [2, 5, 3, 6],
      // Moving tangled warp threads: normalized horizontal span across shafts, elevation row, speed
      warpThreads: [
        { elev: 2.5, minShaft: 0.2, maxShaft: 2.8, speed: 0.78, phase: 0.1, label: 'Tangle α' },
        { elev: 4.0, minShaft: 0.15, maxShaft: 3.1, speed: 0.96, phase: 2.1, label: 'Tangle β' },
        { elev: 5.5, minShaft: 1.0, maxShaft: 3.2, speed: 0.88, phase: 4.0, label: 'Tangle γ' }
      ],
      hint: 'Steer clear of moving tangled warp threads (-2 moves on snag) while hitting exact targets!'
    }
  ];

  // =========================================================================
  // DOM References
  // =========================================================================
  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');

  const elSubtitle = document.getElementById('levelSubtitle');
  const elMoveCard = document.getElementById('moveCard');
  const elMovesLeft = document.getElementById('movesLeftValue');
  const elMovesDelta = document.getElementById('movesDelta');
  const elBudgetFill = document.getElementById('budgetBarFill');
  const elMeasured = document.getElementById('measuredValue');
  const elLampRow = document.getElementById('lampRow');
  const elHypsoReadout = document.getElementById('hypsoReadout');
  const elWarpHint = document.getElementById('warpStatusHint');

  const btnLevel1 = document.getElementById('btnLevel1');
  const btnLevel2 = document.getElementById('btnLevel2');
  const btnRestart = document.getElementById('btnRestart');
  const btnMute = document.getElementById('btnMute');
  const btnHelp = document.getElementById('btnHelp');
  const btnCloseHelp = document.getElementById('btnCloseHelp');

  const btnLeft = document.getElementById('btnLeft');
  const btnBoil = document.getElementById('btnBoil');
  const btnVent = document.getElementById('btnVent');
  const btnRight = document.getElementById('btnRight');

  const stateOverlay = document.getElementById('stateOverlay');
  const overlayBadge = document.getElementById('overlayBadge');
  const overlayTitle = document.getElementById('overlayTitle');
  const overlayMessage = document.getElementById('overlayMessage');
  const overlayMetrics = document.getElementById('overlayMetrics');
  const overlayPrimaryBtn = document.getElementById('overlayPrimaryBtn');
  const overlaySecondaryBtn = document.getElementById('overlaySecondaryBtn');
  const helpOverlay = document.getElementById('helpOverlay');

  // =========================================================================
  // Web Audio Synthesizer (Zero External Assets)
  // =========================================================================
  const SoundFX = {
    ctx: null,
    muted: false,
    ensureCtx() {
      if (this.muted) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    },
    tone(freq, endFreq, duration, type = 'sine', gainVal = 0.09, delay = 0) {
      const c = this.ensureCtx();
      if (!c) return;
      const now = c.currentTime + delay;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== freq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    },
    boil() {
      this.tone(210, 440, 0.16, 'triangle', 0.08);
      this.tone(330, 560, 0.14, 'sine', 0.05, 0.04);
    },
    vent() {
      this.tone(420, 170, 0.15, 'sine', 0.07);
    },
    shuttle() {
      this.tone(260, 310, 0.1, 'triangle', 0.06);
    },
    match() {
      this.tone(523.25, 523.25, 0.14, 'triangle', 0.09, 0);
      this.tone(659.25, 659.25, 0.16, 'triangle', 0.09, 0.07);
      this.tone(783.99, 783.99, 0.24, 'sine', 0.1, 0.14);
    },
    snag() {
      this.tone(175, 85, 0.22, 'sawtooth', 0.09);
      this.tone(140, 70, 0.24, 'square', 0.05, 0.03);
    },
    win() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
        this.tone(f, f, 0.28, 'triangle', 0.09, i * 0.08);
      });
    },
    lose() {
      this.tone(280, 190, 0.22, 'sawtooth', 0.07, 0);
      this.tone(190, 110, 0.32, 'sawtooth', 0.08, 0.18);
    }
  };

  // =========================================================================
  // Layout & Coordinate Helpers
  // =========================================================================
  const W = canvas.width;   // 1100
  const H = canvas.height;  // 620

  const LOFT = {
    topY: 118,
    bottomY: 525,
    leftX: 165,
    rightX: 935
  };

  function getShaftX(shaftIndex, shaftCount) {
    if (shaftCount <= 1) return (LOFT.leftX + LOFT.rightX) / 2;
    const span = LOFT.rightX - LOFT.leftX;
    return LOFT.leftX + (shaftIndex / (shaftCount - 1)) * span;
  }

  function getElevY(elev, maxElev) {
    const span = LOFT.bottomY - LOFT.topY;
    return LOFT.bottomY - (elev / maxElev) * span;
  }

  // =========================================================================
  // Game State
  // =========================================================================
  const state = {
    levelIndex: 0,
    status: 'playing', // 'playing' | 'won' | 'lost'
    loseReason: '',
    shaft: 0,
    elev: 0,
    prevShaft: 0,
    prevElev: 0,

    // Smooth sprite coordinates & collision hitbox
    shuttleX: 0,
    shuttleY: 0,
    startX: 0,
    startY: 0,
    targetX: 0,
    targetY: 0,
    moveProgress: 1,
    moveDuration: 0.19,
    shuttleW: 66,
    shuttleH: 42,

    movesLeft: 5,
    maxBudget: 5,
    movesSpent: 0,
    refundsEarned: 0,
    snagCount: 0,
    measured: [],

    boilGlow: 0,
    ventGlow: 0,
    invulnTimer: 0,
    shakeTimer: 0,
    time: 0,
    deltaFlashTimer: 0,

    warpSprites: [],
    particles: [],
    floatingTexts: [],
    dustMotes: [],
    hoverAction: null
  };

  // Initialize ambient loft dust motes once
  for (let i = 0; i < 28; i++) {
    state.dustMotes.push({
      x: Math.random() * W,
      y: Math.random() * H,
      r: 1 + Math.random() * 2,
      vx: 6 + Math.random() * 10,
      vy: -3 + Math.random() * 6,
      alpha: 0.12 + Math.random() * 0.25
    });
  }

  // =========================================================================
  // Level Loading & Reset
  // =========================================================================
  function loadLevel(index) {
    state.levelIndex = Math.max(0, Math.min(LEVELS.length - 1, index));
    const lvl = LEVELS[state.levelIndex];

    state.status = 'playing';
    state.loseReason = '';
    state.shaft = lvl.startShaft;
    state.elev = lvl.startElev;
    state.prevShaft = lvl.startShaft;
    state.prevElev = lvl.startElev;

    const sx = getShaftX(state.shaft, lvl.shaftCount);
    const sy = getElevY(state.elev, lvl.maxElev);
    state.shuttleX = sx;
    state.shuttleY = sy;
    state.startX = sx;
    state.startY = sy;
    state.targetX = sx;
    state.targetY = sy;
    state.moveProgress = 1;

    state.movesLeft = lvl.startBudget;
    state.maxBudget = lvl.startBudget;
    state.movesSpent = 0;
    state.refundsEarned = 0;
    state.snagCount = 0;
    state.measured = new Array(lvl.shaftCount).fill(false);

    state.boilGlow = 0;
    state.ventGlow = 0;
    state.invulnTimer = 0;
    state.shakeTimer = 0;
    state.deltaFlashTimer = 0;
    state.particles = [];
    state.floatingTexts = [];

    // Build moving tangled warp thread sprites
    state.warpSprites = lvl.warpThreads.map((wt, idx) => {
      const y = getElevY(wt.elev, lvl.maxElev);
      const minX = getShaftX(wt.minShaft, lvl.shaftCount);
      const maxX = getShaftX(wt.maxShaft, lvl.shaftCount);
      return {
        id: idx,
        label: wt.label,
        elev: wt.elev,
        y,
        minX,
        maxX,
        x: (minX + maxX) / 2,
        w: 44,
        h: 22,
        speed: wt.speed,
        phase: wt.phase
      };
    });

    // Update UI chrome
    stateOverlay.classList.add('hidden');
    btnLevel1.classList.toggle('active', state.levelIndex === 0);
    btnLevel2.classList.toggle('active', state.levelIndex === 1);
    elSubtitle.textContent = lvl.name;

    if (lvl.warpThreads.length === 0) {
      elWarpHint.textContent = 'Warp Threads: Inactive (Safe)';
      elWarpHint.classList.remove('danger');
    } else {
      elWarpHint.textContent = `Warp Threads: ${lvl.warpThreads.length} Active Hazards`;
      elWarpHint.classList.add('danger');
    }

    elMovesDelta.textContent = '';
    elMovesDelta.className = 'stat-delta';

    buildLamps(lvl.shaftCount);
    syncHUD();
  }

  function buildLamps(count) {
    elLampRow.innerHTML = '';
    for (let i = 0; i < count; i++) {
      const lamp = document.createElement('span');
      lamp.className = 'lamp';
      elLampRow.appendChild(lamp);
    }
  }

  function syncHUD() {
    const lvl = LEVELS[state.levelIndex];
    elMovesLeft.textContent = state.movesLeft;

    const pct = Math.max(0, Math.min(100, (state.movesLeft / Math.max(state.maxBudget, 6)) * 100));
    elBudgetFill.style.width = `${pct}%`;
    if (state.movesLeft <= 1) {
      elBudgetFill.style.background = 'linear-gradient(90deg, #e6495c, #ff7a88)';
    } else if (state.movesLeft <= 2) {
      elBudgetFill.style.background = 'linear-gradient(90deg, #d96b38, #f0a83c)';
    } else {
      elBudgetFill.style.background = 'linear-gradient(90deg, #49a874, #6ee09e)';
    }

    elMoveCard.classList.toggle('low-budget', state.movesLeft <= 2 && state.status === 'playing');

    const calibratedCount = state.measured.filter(Boolean).length;
    elMeasured.textContent = `${calibratedCount} / ${lvl.shaftCount}`;
    const lamps = elLampRow.querySelectorAll('.lamp');
    lamps.forEach((lamp, i) => {
      lamp.classList.toggle('lit', Boolean(state.measured[i]));
    });

    elHypsoReadout.textContent = `S${state.shaft + 1} · E${state.elev}`;

    // Disable out-of-bounds control dock buttons
    const isPlaying = state.status === 'playing' && state.moveProgress >= 1;
    btnLeft.disabled = !isPlaying || state.shaft <= 0;
    btnRight.disabled = !isPlaying || state.shaft >= lvl.shaftCount - 1;
    btnBoil.disabled = !isPlaying || state.elev + 2 > lvl.maxElev;
    btnVent.disabled = !isPlaying || state.elev - 1 < 0;
  }

  function flashDelta(text, isGood) {
    elMovesDelta.textContent = text;
    elMovesDelta.className = `stat-delta ${isGood ? 'show-good' : 'show-bad'}`;
    state.deltaFlashTimer = 1.1;
    if (isGood) {
      elMoveCard.classList.add('flash-refund');
      setTimeout(() => elMoveCard.classList.remove('flash-refund'), 450);
    }
  }

  // =========================================================================
  // Core Mechanics: Boil (+2), Vent (-1), Shuttle Left/Right
  // =========================================================================
  function performMove(action) {
    if (state.status !== 'playing') return;
    if (state.moveProgress < 1) return; // Wait for brief glide animation (~190ms)
    if (!helpOverlay.classList.contains('hidden')) return;

    const lvl = LEVELS[state.levelIndex];
    let nextShaft = state.shaft;
    let nextElev = state.elev;

    if (action === 'left') {
      if (state.shaft <= 0) return;
      nextShaft -= 1;
    } else if (action === 'right') {
      if (state.shaft >= lvl.shaftCount - 1) return;
      nextShaft += 1;
    } else if (action === 'boil') {
      if (state.elev + 2 > lvl.maxElev) {
        addFloatingText(state.shuttleX, state.shuttleY - 34, 'MAX PRESSURE', '#f0a83c');
        return;
      }
      nextElev += 2;
      state.boilGlow = 1;
      spawnSteamBurst(state.shuttleX - 14, state.shuttleY - 12, '#f0a83c', 12);
      SoundFX.boil();
    } else if (action === 'vent') {
      if (state.elev - 1 < 0) {
        addFloatingText(state.shuttleX, state.shuttleY - 34, 'AT BASELINE 0', '#8ad3e6');
        return;
      }
      nextElev -= 1;
      state.ventGlow = 1;
      spawnSteamBurst(state.shuttleX + 14, state.shuttleY + 12, '#8ad3e6', 10);
      SoundFX.vent();
    } else {
      return;
    }

    if (action === 'left' || action === 'right') {
      SoundFX.shuttle();
      spawnSteamBurst(state.shuttleX, state.shuttleY, '#e6d3b3', 6);
    }

    // Spend 1 move from strict move budget
    state.prevShaft = state.shaft;
    state.prevElev = state.elev;
    state.shaft = nextShaft;
    state.elev = nextElev;

    state.movesLeft -= 1;
    state.movesSpent += 1;
    flashDelta('-1 Move', false);

    state.startX = state.shuttleX;
    state.startY = state.shuttleY;
    state.targetX = getShaftX(nextShaft, lvl.shaftCount);
    state.targetY = getElevY(nextElev, lvl.maxElev);
    state.moveProgress = 0;

    syncHUD();
  }

  function onShuttleArrive() {
    if (state.status !== 'playing') return;
    const lvl = LEVELS[state.levelIndex];
    const targetElev = lvl.targets[state.shaft];

    // Exact Match Check (Sprite alignment with shaft target beacon)
    if (!state.measured[state.shaft] && state.elev === targetElev) {
      state.measured[state.shaft] = true;
      state.movesLeft += lvl.exactRefund;
      state.maxBudget = Math.max(state.maxBudget, state.movesLeft);
      state.refundsEarned += lvl.exactRefund;

      SoundFX.match();
      flashDelta(`+${lvl.exactRefund} REFUND`, true);
      addFloatingText(state.shuttleX, state.shuttleY - 38, `EXACT MATCH! +${lvl.exactRefund} STEPS`, '#52c987');
      spawnSteamBurst(state.shuttleX, state.shuttleY, '#52c987', 22);
    }

    syncHUD();

    // Check Win Condition
    if (state.measured.every(Boolean)) {
      triggerWin();
      return;
    }

    // Check Out-of-Moves Lose Condition
    if (state.movesLeft <= 0) {
      triggerLose('budget');
    }
  }

  function handleWarpCollision(warp) {
    if (state.status !== 'playing' || state.invulnTimer > 0) return;

    const lvl = LEVELS[state.levelIndex];
    state.invulnTimer = 1.15;
    state.shakeTimer = 0.28;
    state.snagCount += 1;
    state.movesLeft = Math.max(0, state.movesLeft - 2);

    SoundFX.snag();
    flashDelta('-2 SNAGGED!', false);
    addFloatingText(state.shuttleX, state.shuttleY - 40, 'WARP SNAG! -2 MOVES', '#ff6b7d');
    spawnSteamBurst(state.shuttleX, state.shuttleY, '#e6495c', 22);

    // Knock shuttle back cleanly to previous safe grid node if mid-transit
    if (state.moveProgress < 1) {
      state.shaft = state.prevShaft;
      state.elev = state.prevElev;
      state.targetX = getShaftX(state.shaft, lvl.shaftCount);
      state.targetY = getElevY(state.elev, lvl.maxElev);
      state.startX = state.shuttleX;
      state.startY = state.shuttleY;
      state.moveProgress = 0.15;
    }

    syncHUD();

    if (state.movesLeft <= 0) {
      triggerLose('tangled');
    }
  }

  function triggerWin() {
    state.status = 'won';
    syncHUD();
    SoundFX.win();

    const lvl = LEVELS[state.levelIndex];
    const isFinal = state.levelIndex === LEVELS.length - 1;

    overlayBadge.textContent = isFinal ? 'MASTER WEAVER' : 'LOFT CALIBRATED';
    overlayBadge.className = 'overlay-badge win';
    overlayTitle.textContent = isFinal
      ? 'All Hypsometers Calibrated!'
      : 'Level 1 Complete!';
    overlayMessage.textContent = isFinal
      ? 'You navigated the tangled warp threads and balanced every barometric shaft within the move budget.'
      : 'You mastered the two-node hypsometer! Ready for active tangled warp threads in the finale?';

    overlayMetrics.innerHTML = `
      <div class="metric-box"><span>Moves Left</span><strong>${state.movesLeft}</strong></div>
      <div class="metric-box"><span>Refunds Won</span><strong>+${state.refundsEarned}</strong></div>
      <div class="metric-box"><span>Warp Snags</span><strong>${state.snagCount}</strong></div>
    `;

    overlayPrimaryBtn.textContent = isFinal ? 'Play Level 1 Again' : 'Start Level 2 Finale →';
    overlayPrimaryBtn.onclick = () => loadLevel(isFinal ? 0 : state.levelIndex + 1);
    overlaySecondaryBtn.textContent = 'Replay Level (R)';
    overlaySecondaryBtn.onclick = () => loadLevel(state.levelIndex);

    stateOverlay.classList.remove('hidden');
  }

  function triggerLose(reason) {
    state.status = 'lost';
    state.loseReason = reason;
    syncHUD();
    SoundFX.lose();

    const lvl = LEVELS[state.levelIndex];
    const calibratedCount = state.measured.filter(Boolean).length;

    overlayBadge.textContent = reason === 'tangled' ? 'WARP SNAG' : 'BUDGET DEPLETED';
    overlayBadge.className = 'overlay-badge lose';
    overlayTitle.textContent = reason === 'tangled'
      ? 'Snagged in Tangled Warp!'
      : 'Loom Stalled — Out of Moves';
    overlayMessage.textContent = reason === 'tangled'
      ? 'A moving tangled warp thread drained the last of your move budget. Time your boils and glides between the crimson knots.'
      : 'You ran out of moves before calibrating all vertical shafts. Plan +2 boils and -1 vents to earn +2 exact-match refunds!';

    overlayMetrics.innerHTML = `
      <div class="metric-box"><span>Calibrated</span><strong>${calibratedCount} / ${lvl.shaftCount}</strong></div>
      <div class="metric-box"><span>Moves Spent</span><strong>${state.movesSpent}</strong></div>
      <div class="metric-box"><span>Refunds Won</span><strong>+${state.refundsEarned}</strong></div>
    `;

    overlayPrimaryBtn.textContent = 'Instant Restart (R)';
    overlayPrimaryBtn.onclick = () => loadLevel(state.levelIndex);
    overlaySecondaryBtn.textContent = state.levelIndex === 1 ? 'Back to Level 1' : 'How to Play';
    overlaySecondaryBtn.onclick = () => {
      if (state.levelIndex === 1) {
        loadLevel(0);
      } else {
        helpOverlay.classList.remove('hidden');
      }
    };

    stateOverlay.classList.remove('hidden');
  }

  // =========================================================================
  // Particles & Floating Feedback
  // =========================================================================
  function spawnSteamBurst(x, y, color, count) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 28 + Math.random() * 95;
      state.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 22,
        r: 2.2 + Math.random() * 3.8,
        life: 0.4 + Math.random() * 0.4,
        maxLife: 0.8,
        color
      });
    }
  }

  function addFloatingText(x, y, text, color) {
    state.floatingTexts.push({
      x,
      y,
      text,
      color,
      life: 1.2,
      maxLife: 1.2
    });
  }

  // =========================================================================
  // Update Loop (Physics, Sprite Movement & Collisions)
  // =========================================================================
  let lastTimestamp = 0;

  function update(dt) {
    state.time += dt;

    if (state.boilGlow > 0) state.boilGlow = Math.max(0, state.boilGlow - dt * 2.2);
    if (state.ventGlow > 0) state.ventGlow = Math.max(0, state.ventGlow - dt * 2.2);
    if (state.invulnTimer > 0) state.invulnTimer = Math.max(0, state.invulnTimer - dt);
    if (state.shakeTimer > 0) state.shakeTimer = Math.max(0, state.shakeTimer - dt);
    if (state.deltaFlashTimer > 0) {
      state.deltaFlashTimer -= dt;
      if (state.deltaFlashTimer <= 0) {
        elMovesDelta.className = 'stat-delta';
      }
    }

    // Update ambient loft dust
    for (const m of state.dustMotes) {
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      if (m.x > W + 10) m.x = -10;
      if (m.y < -10) m.y = H + 10;
      if (m.y > H + 10) m.y = -10;
    }

    // Smooth shuttle sprite interpolation
    if (state.moveProgress < 1) {
      state.moveProgress = Math.min(1, state.moveProgress + dt / state.moveDuration);
      const t = 1 - Math.pow(1 - state.moveProgress, 3); // easeOutCubic
      state.shuttleX = state.startX + (state.targetX - state.startX) * t;
      state.shuttleY = state.startY + (state.targetY - state.startY) * t;

      if (state.moveProgress >= 1) {
        state.shuttleX = state.targetX;
        state.shuttleY = state.targetY;
        onShuttleArrive();
      }
    }

    // Update moving tangled warp threads & check AABB sprite collisions
    if (state.status === 'playing') {
      for (const wt of state.warpSprites) {
        const wave = (Math.sin(state.time * wt.speed * 2.2 + wt.phase) + 1) * 0.5;
        wt.x = wt.minX + (wt.maxX - wt.minX) * wave;

        // AABB collision check between Shuttle Sprite and Tangled Warp Sprite
        const halfSW = state.shuttleW * 0.42;
        const halfSH = state.shuttleH * 0.42;
        const halfWW = wt.w * 0.45;
        const halfWH = wt.h * 0.45;

        const overlapX = Math.abs(state.shuttleX - wt.x) < (halfSW + halfWW);
        const overlapY = Math.abs(state.shuttleY - wt.y) < (halfSH + halfWH);

        if (overlapX && overlapY) {
          handleWarpCollision(wt);
          break;
        }
      }
    }

    // Update particles
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy -= 18 * dt;
      p.life -= dt;
      if (p.life <= 0) state.particles.splice(i, 1);
    }

    // Update floating text notifications
    for (let i = state.floatingTexts.length - 1; i >= 0; i--) {
      const ft = state.floatingTexts[i];
      ft.y -= 32 * dt;
      ft.life -= dt;
      if (ft.life <= 0) state.floatingTexts.splice(i, 1);
    }
  }

  // =========================================================================
  // Rendering (2D Canvas Scene)
  // =========================================================================
  function render() {
    const lvl = LEVELS[state.levelIndex];
    ctx.save();

    // Micro-shake on warp snag
    if (state.shakeTimer > 0) {
      const mag = (state.shakeTimer / 0.28) * 6;
      ctx.translate((Math.random() - 0.5) * mag * 2, (Math.random() - 0.5) * mag * 2);
    }

    drawTapestryLoftBackground(lvl);
    drawWeftRailsAndShafts(lvl);
    drawWarpThreads();
    drawShuttleHypsometer(lvl);
    drawParticlesAndText();
    drawCanvasHintRibbon(lvl);

    ctx.restore();
  }

  function drawTapestryLoftBackground(lvl) {
    // Warm timber loft backdrop
    const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, '#231812');
    bgGrad.addColorStop(0.55, '#19120d');
    bgGrad.addColorStop(1, '#120d09');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Sunbeam shafts from high loft windows
    ctx.save();
    for (let i = 0; i < 3; i++) {
      const bx = 180 + i * 310;
      const beam = ctx.createLinearGradient(bx, 0, bx + 120, H);
      beam.addColorStop(0, 'rgba(255, 214, 150, 0.08)');
      beam.addColorStop(1, 'rgba(255, 214, 150, 0)');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(bx, 0);
      ctx.lineTo(bx + 110, 0);
      ctx.lineTo(bx + 260, H);
      ctx.lineTo(bx + 90, H);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Hanging decorative woven tapestries between shafts
    for (let i = 0; i < lvl.shaftCount - 1; i++) {
      const x1 = getShaftX(i, lvl.shaftCount);
      const x2 = getShaftX(i + 1, lvl.shaftCount);
      const cx = (x1 + x2) / 2;
      const tapW = Math.min(118, (x2 - x1) * 0.46);
      const tapH = 290;
      const tapY = 82;

      // Tapestry cloth
      const clothGrad = ctx.createLinearGradient(cx, tapY, cx, tapY + tapH);
      clothGrad.addColorStop(0, i % 2 === 0 ? '#3a2433' : '#26333d');
      clothGrad.addColorStop(1, '#241816');
      ctx.fillStyle = clothGrad;
      ctx.fillRect(cx - tapW / 2, tapY, tapW, tapH);

      ctx.strokeStyle = 'rgba(218, 176, 108, 0.25)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx - tapW / 2, tapY, tapW, tapH);

      // Woven diamond motifs inside tapestry
      ctx.strokeStyle = 'rgba(240, 178, 92, 0.2)';
      for (let r = 0; r < 4; r++) {
        const dy = tapY + 46 + r * 62;
        ctx.beginPath();
        ctx.moveTo(cx, dy - 18);
        ctx.lineTo(cx + 22, dy);
        ctx.lineTo(cx, dy + 18);
        ctx.lineTo(cx - 22, dy);
        ctx.closePath();
        ctx.stroke();
      }
    }

    // Timber rafters & upper loom beam
    ctx.fillStyle = '#312117';
    ctx.fillRect(0, 0, W, 56);
    ctx.fillStyle = '#473021';
    ctx.fillRect(0, 52, W, 8);
    ctx.fillStyle = '#281b13';
    ctx.fillRect(0, H - 56, W, 56);
    ctx.fillStyle = '#523826';
    ctx.fillRect(0, H - 60, W, 5);

    // Floating dust motes
    for (const m of state.dustMotes) {
      ctx.fillStyle = `rgba(255, 224, 170, ${m.alpha})`;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawWeftRailsAndShafts(lvl) {
    const firstX = getShaftX(0, lvl.shaftCount);
    const lastX = getShaftX(lvl.shaftCount - 1, lvl.shaftCount);

    // Horizontal weft guide lines at every integer elevation step
    for (let e = 0; e <= lvl.maxElev; e++) {
      const y = getElevY(e, lvl.maxElev);
      ctx.strokeStyle = e === state.elev
        ? 'rgba(240, 168, 60, 0.22)'
        : 'rgba(220, 190, 145, 0.08)';
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 7]);
      ctx.beginPath();
      ctx.moveTo(firstX - 36, y);
      ctx.lineTo(lastX + 36, y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Left elevation scale label
      ctx.fillStyle = e === state.elev ? '#f5c778' : 'rgba(210, 188, 155, 0.55)';
      ctx.font = '600 12px Consolas, monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(`E${e}`, firstX - 46, y);
    }

    // Draw each Vertical Loom Shaft
    for (let s = 0; s < lvl.shaftCount; s++) {
      const sx = getShaftX(s, lvl.shaftCount);
      const isMeasured = state.measured[s];
      const isCurrent = s === state.shaft;
      const targetElev = lvl.targets[s];
      const targetY = getElevY(targetElev, lvl.maxElev);

      // Hover highlight for adjacent clickable shaft
      if (state.hoverAction === `shaft-${s}`) {
        ctx.fillStyle = 'rgba(240, 168, 60, 0.08)';
        ctx.fillRect(sx - 44, LOFT.topY - 26, 88, LOFT.bottomY - LOFT.topY + 52);
      }

      // Vertical shaft backing frame
      ctx.fillStyle = isCurrent ? 'rgba(65, 48, 34, 0.72)' : 'rgba(38, 28, 20, 0.68)';
      ctx.strokeStyle = isMeasured
        ? 'rgba(82, 201, 135, 0.65)'
        : isCurrent
          ? 'rgba(240, 168, 60, 0.55)'
          : 'rgba(165, 125, 75, 0.32)';
      ctx.lineWidth = 2;
      roundRect(ctx, sx - 28, LOFT.topY - 18, 56, LOFT.bottomY - LOFT.topY + 36, 10);
      ctx.fill();
      ctx.stroke();

      // Twin taut warp strings inside shaft
      ctx.strokeStyle = 'rgba(232, 198, 138, 0.34)';
      ctx.lineWidth = 1.5;
      [-10, 10].forEach((dx) => {
        ctx.beginPath();
        ctx.moveTo(sx + dx, LOFT.topY - 14);
        ctx.lineTo(sx + dx, LOFT.bottomY + 14);
        ctx.stroke();
      });

      // Elevation notch pegs along the shaft
      for (let e = 0; e <= lvl.maxElev; e++) {
        const y = getElevY(e, lvl.maxElev);
        ctx.fillStyle = e === targetElev
          ? (isMeasured ? '#52c987' : '#f0a83c')
          : 'rgba(215, 185, 140, 0.32)';
        ctx.beginPath();
        ctx.arc(sx, y, e === targetElev ? 6 : 3.2, 0, Math.PI * 2);
        ctx.fill();
      }

      // Target Elevation Beacon Sprite on the Shaft
      const pulse = 1 + Math.sin(state.time * 4.2 + s) * 0.14;
      ctx.save();
      ctx.translate(sx, targetY);
      if (isMeasured) {
        ctx.fillStyle = 'rgba(82, 201, 135, 0.22)';
        ctx.strokeStyle = '#52c987';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, 22, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#9bf0be';
        ctx.font = 'bold 16px Segoe UI, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('✓', 0, 1);
      } else {
        ctx.fillStyle = 'rgba(240, 168, 60, 0.18)';
        ctx.strokeStyle = '#f0a83c';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(0, 0, 19 * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Target tag badge to the right of the peg
        ctx.fillStyle = '#2d1e12';
        ctx.strokeStyle = '#f0a83c';
        ctx.lineWidth = 1.5;
        roundRect(ctx, 24, -12, 46, 24, 6);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#ffd584';
        ctx.font = 'bold 12px Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`→E${targetElev}`, 47, 0);
      }
      ctx.restore();

      // Shaft header plaque
      ctx.fillStyle = isMeasured ? '#1d3a2c' : '#2b1e15';
      ctx.strokeStyle = isMeasured ? '#52c987' : '#9a7442';
      ctx.lineWidth = 1.5;
      roundRect(ctx, sx - 42, LOFT.topY - 54, 84, 26, 7);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isMeasured ? '#9bf0be' : '#f5ebd9';
      ctx.font = '700 12px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`SHAFT ${s + 1}`, sx, LOFT.topY - 41);
    }
  }

  function drawWarpThreads() {
    for (const wt of state.warpSprites) {
      // Glowing guide wire showing full patrol path
      ctx.strokeStyle = 'rgba(230, 73, 92, 0.28)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(wt.minX, wt.y);
      ctx.lineTo(wt.maxX, wt.y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Moving Tangled Warp Knot Sprite
      ctx.save();
      ctx.translate(wt.x, wt.y);

      // Danger aura
      const aura = ctx.createRadialGradient(0, 0, 4, 0, 0, 30);
      aura.addColorStop(0, 'rgba(230, 73, 92, 0.52)');
      aura.addColorStop(1, 'rgba(230, 73, 92, 0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(0, 0, 30, 0, Math.PI * 2);
      ctx.fill();

      // Tangled thread loops
      ctx.strokeStyle = '#ff6b7d';
      ctx.lineWidth = 2.4;
      for (let k = 0; k < 3; k++) {
        const rot = state.time * 2.5 + k * 1.05;
        ctx.save();
        ctx.rotate(rot);
        ctx.beginPath();
        ctx.ellipse(0, 0, 20, 8, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Core knot
      ctx.fillStyle = '#8b1627';
      ctx.strokeStyle = '#ffc1c8';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.restore();
    }
  }

  function drawShuttleHypsometer(lvl) {
    ctx.save();
    ctx.translate(state.shuttleX, state.shuttleY);

    // Invulnerability flicker after warp snag
    if (state.invulnTimer > 0 && Math.floor(state.invulnTimer * 16) % 2 === 0) {
      ctx.globalAlpha = 0.45;
    }

    // Soft ambient shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.beginPath();
    ctx.ellipse(0, 22, 34, 8, 0, 0, Math.PI * 2);
    ctx.fill();

    // Wooden & brass weaver's shuttle boat body
    ctx.fillStyle = '#734424';
    ctx.strokeStyle = '#e4b572';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-38, 0);
    ctx.quadraticCurveTo(-24, -19, 0, -19);
    ctx.quadraticCurveTo(24, -19, 38, 0);
    ctx.quadraticCurveTo(24, 19, 0, 19);
    ctx.quadraticCurveTo(-24, 19, -38, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Brass pointed tips
    ctx.fillStyle = '#d9a456';
    [[-38, -26], [38, 26]].forEach(([tipX, innerX]) => {
      ctx.beginPath();
      ctx.moveTo(tipX, 0);
      ctx.lineTo(innerX, -8);
      ctx.lineTo(innerX, 8);
      ctx.closePath();
      ctx.fill();
    });

    // Two-Node Barometric Glass Tubes mounted inside Shuttle
    // Node I (Left): Boil +2 (Amber/Copper)
    drawMiniTube(-13, -12, 10, 24, '#f0a83c', 0.45 + state.boilGlow * 0.55, state.elev / lvl.maxElev);
    // Node II (Right): Vent -1 (Cyan Steam)
    drawMiniTube(3, -12, 10, 24, '#8ad3e6', 0.4 + state.ventGlow * 0.6, 1 - state.elev / lvl.maxElev);

    // Elevation Step Pill on Shuttle
    ctx.fillStyle = '#1b130d';
    ctx.strokeStyle = '#f0a83c';
    ctx.lineWidth = 1.2;
    roundRect(ctx, -18, -35, 36, 15, 5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fff3de';
    ctx.font = 'bold 10px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`E${state.elev}`, 0, -27.5);

    ctx.restore();
  }

  function drawMiniTube(x, y, w, h, color, intensity, fillRatio) {
    ctx.fillStyle = 'rgba(15, 12, 10, 0.85)';
    ctx.strokeStyle = 'rgba(255, 240, 210, 0.55)';
    ctx.lineWidth = 1.2;
    roundRect(ctx, x, y, w, h, 4);
    ctx.fill();
    ctx.stroke();

    const clamped = Math.max(0.18, Math.min(0.92, fillRatio));
    const fillH = (h - 4) * clamped;
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.55 + intensity * 0.45;
    roundRect(ctx, x + 2, y + h - 2 - fillH, w - 4, fillH, 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawParticlesAndText() {
    for (const p of state.particles) {
      const a = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    for (const ft of state.floatingTexts) {
      const a = Math.min(1, (ft.life / ft.maxLife) * 1.4);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = 'bold 14px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
      ctx.fillText(ft.text, ft.x + 1, ft.y + 1);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    }
  }

  function drawCanvasHintRibbon(lvl) {
    ctx.fillStyle = 'rgba(25, 18, 13, 0.82)';
    ctx.strokeStyle = 'rgba(190, 145, 85, 0.35)';
    ctx.lineWidth = 1;
    roundRect(ctx, 180, H - 44, W - 360, 28, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#e7d5b8';
    ctx.font = '500 12.5px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lvl.hint, W / 2, H - 30);
  }

  function roundRect(c, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + rad, y);
    c.arcTo(x + w, y, x + w, y + h, rad);
    c.arcTo(x + w, y + h, x, y + h, rad);
    c.arcTo(x, y + h, x, y, rad);
    c.arcTo(x, y, x + w, y, rad);
    c.closePath();
  }

  // =========================================================================
  // Animation Loop
  // =========================================================================
  function loop(ts) {
    if (!lastTimestamp) lastTimestamp = ts;
    const dt = Math.min(0.05, (ts - lastTimestamp) / 1000);
    lastTimestamp = ts;

    update(dt);
    render();
    requestAnimationFrame(loop);
  }

  // =========================================================================
  // Input Handling (Keyboard + Mouse Canvas + Dock Buttons)
  // =========================================================================
  window.addEventListener('keydown', (e) => {
    const key = e.key.toLowerCase();

    if (key === 'r') {
      e.preventDefault();
      loadLevel(state.levelIndex);
      return;
    }

    if (key === 'm') {
      toggleMute();
      return;
    }

    if (key === '?' || key === 'h') {
      helpOverlay.classList.toggle('hidden');
      return;
    }

    if (key === 'escape') {
      helpOverlay.classList.add('hidden');
      return;
    }

    if (state.status !== 'playing' && (key === 'enter' || key === ' ')) {
      e.preventDefault();
      overlayPrimaryBtn.click();
      return;
    }

    if (key === 'arrowleft' || key === 'a') {
      e.preventDefault();
      performMove('left');
    } else if (key === 'arrowright' || key === 'd') {
      e.preventDefault();
      performMove('right');
    } else if (key === 'arrowup' || key === 'w') {
      e.preventDefault();
      performMove('boil');
    } else if (key === 'arrowdown' || key === 's') {
      e.preventDefault();
      performMove('vent');
    }
  });

  function getCanvasCoords(evt) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = W / rect.width;
    const scaleY = H / rect.height;
    return {
      x: (evt.clientX - rect.left) * scaleX,
      y: (evt.clientY - rect.top) * scaleY
    };
  }

  canvas.addEventListener('mousemove', (evt) => {
    if (state.status !== 'playing') {
      state.hoverAction = null;
      return;
    }
    const { x, y } = getCanvasCoords(evt);
    const lvl = LEVELS[state.levelIndex];
    state.hoverAction = null;

    for (let s = 0; s < lvl.shaftCount; s++) {
      const sx = getShaftX(s, lvl.shaftCount);
      if (Math.abs(x - sx) < 44 && y >= LOFT.topY - 30 && y <= LOFT.bottomY + 30) {
        if (s === state.shaft - 1 || s === state.shaft + 1) {
          state.hoverAction = `shaft-${s}`;
        }
      }
    }
  });

  canvas.addEventListener('click', (evt) => {
    if (state.status !== 'playing') return;
    const { x, y } = getCanvasCoords(evt);
    const lvl = LEVELS[state.levelIndex];

    // Click an adjacent shaft to shuttle Left/Right
    for (let s = 0; s < lvl.shaftCount; s++) {
      const sx = getShaftX(s, lvl.shaftCount);
      if (Math.abs(x - sx) < 46 && y >= LOFT.topY - 50 && y <= LOFT.bottomY + 30) {
        if (s === state.shaft - 1) {
          performMove('left');
          return;
        }
        if (s === state.shaft + 1) {
          performMove('right');
          return;
        }
        if (s === state.shaft) {
          // Click above shuttle on current shaft -> Boil +2; below -> Vent -1
          if (y < state.shuttleY - 12) {
            performMove('boil');
          } else if (y > state.shuttleY + 12) {
            performMove('vent');
          }
          return;
        }
      }
    }
  });

  // Control Dock & HUD Buttons
  btnLeft.addEventListener('click', () => performMove('left'));
  btnRight.addEventListener('click', () => performMove('right'));
  btnBoil.addEventListener('click', () => performMove('boil'));
  btnVent.addEventListener('click', () => performMove('vent'));

  btnLevel1.addEventListener('click', () => loadLevel(0));
  btnLevel2.addEventListener('click', () => loadLevel(1));
  btnRestart.addEventListener('click', () => loadLevel(state.levelIndex));

  function toggleMute() {
    SoundFX.muted = !SoundFX.muted;
    btnMute.textContent = SoundFX.muted ? '🔇' : '🔊';
  }
  btnMute.addEventListener('click', toggleMute);

  btnHelp.addEventListener('click', () => helpOverlay.classList.remove('hidden'));
  btnCloseHelp.addEventListener('click', () => helpOverlay.classList.add('hidden'));

  // Boot Level 1
  loadLevel(0);
  requestAnimationFrame(loop);
})();
