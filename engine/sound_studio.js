/**
 * Unified Cinema Foley, Tactile ASMR & Custom SFX Engine (SoundStudio 2.0)
 * - Zero water-drop / synth-bloop chirps: uses physical micro-transients, modal resonators,
 *   warm tape saturation, and procedural stereo architectural studio reverb (ConvolverNode).
 * - Identical output in live Web Audio preview AND deterministic OfflineAudioContext MP4 export.
 * - Supports custom user audio overrides per slot (UI upload OR drop files into assets/sfx/<brand>/).
 */
(function () {
    const PACKS = {
        apple_tactile: {
            name: '✨ Apple Tactile & Felt (Prémium Kávézó ASMR)',
            reverbSec: 0.62,
            reverbWet: 0.28,
            reverbDamp: 3200
        },
        steel_civic: {
            name: '🏙️ Brushed Metal & Studio Foley (Precíziós Acél & Üveg)',
            reverbSec: 0.44,
            reverbWet: 0.22,
            reverbDamp: 4200
        },
        asmr_wood: {
            name: '🪵 Meleg Kávézó ASMR (Diófa, Kerámia & Bőr)',
            reverbSec: 0.78,
            reverbWet: 0.34,
            reverbDamp: 2300
        }
    };

    const BRAND_SLOTS = {
        quards: [
            { slot: 'tick',   label: 'Kattanás (Haptic / Kártya)',     desc: 'Címsorok, kártyák, számlálók' },
            { slot: 'impact', label: 'Mély Dobbanás (Velvet Sub)',     desc: 'Jelenetváltás, erős statisztika' },
            { slot: 'whoosh', label: 'Áttűnés (Selyem / Lapozás)',     desc: 'Gyors kameramozgás, vágás' },
            { slot: 'stamp',  label: 'Pecsét / Kávézó Kattanás',       desc: 'Pecsétgyűjtés, kártya-aktiválás' },
            { slot: 'push',   label: 'iOS Lock-Screen Jelzés',         desc: 'Értesítés beúszása' },
            { slot: 'ding',   label: 'Wallet / Kristály Visszajelzés', desc: 'Apple Wallet, sikeres beváltás' },
            { slot: 'rise',   label: 'Meleg Akkord / Adat-emelkedés',  desc: 'Grafikonok, záró feloldás' },
            { slot: 'rustle', label: 'Papírblokk / Karton Zörgés',     desc: 'Elveszett blokk, papírkártya' }
        ],
        rebelt: [
            { slot: 'tick',   label: 'Precíziós Kattanás (Alumínium)', desc: 'Számlálók, kártyák, dominó' },
            { slot: 'impact', label: 'Utcai / Kő Dobbanás (Sub)',      desc: 'Erős adat, probléma-beütés' },
            { slot: 'whoosh', label: 'Tiszta Légáram / Csúszka',       desc: 'Előtte-utána váltás, vágás' },
            { slot: 'clink',  label: 'Palack & Acélgyűrű (P3 Foley)',  desc: 'PET/üveg behelyezés a gyűrűbe' },
            { slot: 'metal',  label: '76mm Oszlop Acélrögzítés',       desc: 'P3 gyűrű mechanikus záródás' },
            { slot: 'ding',   label: 'Skandináv Marimba Visszajelzés', desc: 'Tiszta megerősítés (zéró csipogás)' },
            { slot: 'rustle', label: 'Kuka / Zacskó Zörgés',           desc: 'Előtte-káosz effekt' }
        ]
    };

    // Per-context cached DSP resources (WeakMap so OfflineAudioContext gets garbage collected)
    const ctxCache = new WeakMap();

    function getCtxResources(ctx, packKey) {
        let entry = ctxCache.get(ctx);
        if (!entry) {
            const sr = ctx.sampleRate;

            // 1. Crisp broadband transient noise (for wood, ceramic, paper, metal strikes)
            const whiteLen = Math.floor(sr * 1.0);
            const whiteBuf = ctx.createBuffer(1, whiteLen, sr);
            const wd = whiteBuf.getChannelData(0);
            for (let i = 0; i < whiteLen; i++) wd[i] = Math.random() * 2 - 1;

            // 2. Velvety pink/brown air noise (for silky non-hissing whooshes)
            const pinkLen = Math.floor(sr * 1.4);
            const pinkBuf = ctx.createBuffer(2, pinkLen, sr);
            for (let ch = 0; ch < 2; ch++) {
                const pd = pinkBuf.getChannelData(ch);
                let b0 = 0, b1 = 0, b2 = 0, b3 = 0;
                for (let i = 0; i < pinkLen; i++) {
                    const w = Math.random() * 2 - 1;
                    b0 = 0.997 * b0 + w * 0.029;
                    b1 = 0.985 * b1 + w * 0.032;
                    b2 = 0.950 * b2 + w * 0.048;
                    b3 = 0.850 * b3 + w * 0.065;
                    pd[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + b3) * 1.15));
                }
            }

            // 3. Warm soft-clip saturation curve (makes bass audible on phone speakers!)
            const curve = new Float32Array(256);
            for (let i = 0; i < 256; i++) {
                const x = (i / 127.5) - 1;
                curve[i] = Math.tanh(x * 1.85);
            }

            entry = { whiteBuf, pinkBuf, satCurve: curve, reverbs: {} };
            ctxCache.set(ctx, entry);
        }

        const pKey = PACKS[packKey] ? packKey : 'apple_tactile';
        if (!entry.reverbs[pKey]) {
            const pack = PACKS[pKey];
            const sr = ctx.sampleRate;
            const len = Math.floor(sr * pack.reverbSec);
            const ir = ctx.createBuffer(2, len, sr);
            // Smooth exponentially damped stereo room IR with low-pass air absorption
            const alpha = Math.min(0.95, (2 * Math.PI * pack.reverbDamp) / (sr + 2 * Math.PI * pack.reverbDamp));
            for (let ch = 0; ch < 2; ch++) {
                const d = ir.getChannelData(ch);
                let lp = 0;
                for (let i = 0; i < len; i++) {
                    const env = Math.pow(1 - i / len, 2.75);
                    // Subtle early studio reflection taps at 11ms & 23ms
                    const early = (i === Math.floor(sr * (0.011 + ch * 0.004)) ? 0.45 : 0) +
                                  (i === Math.floor(sr * (0.024 + ch * 0.005)) ? 0.28 : 0);
                    const raw = (Math.random() * 2 - 1) * env * 0.55 + early;
                    lp += alpha * (raw - lp);
                    d[i] = lp;
                }
            }
            const conv = ctx.createConvolver();
            conv.buffer = ir;
            const wetGain = ctx.createGain();
            wetGain.gain.value = pack.reverbWet;
            conv.connect(wetGain);
            entry.reverbs[pKey] = { conv, wetGain, connectedTo: new WeakSet() };
        }
        return { ...entry, rev: entry.reverbs[pKey] };
    }

    function ensureReverbRoute(rev, dest) {
        if (!rev.connectedTo.has(dest)) {
            rev.wetGain.connect(dest);
            rev.connectedTo.add(dest);
        }
    }

    function makeSaturator(ctx, curve) {
        const ws = ctx.createWaveShaper();
        ws.curve = curve;
        ws.oversample = '2x';
        return ws;
    }

    // Play a warm acoustic felt/mallet tone (fixed frequency — ZERO pitch-drop water effect!)
    function playAcousticNote(ctx, dryDest, wetDest, freq, startT, dur, peakGain, warmth = 0.22) {
        const out = ctx.createGain();
        out.gain.setValueAtTime(0.0001, startT);
        out.gain.linearRampToValueAtTime(peakGain, startT + 0.011);
        out.gain.exponentialRampToValueAtTime(peakGain * 0.38, startT + Math.min(dur * 0.35, 0.14));
        out.gain.exponentialRampToValueAtTime(0.0005, startT + dur);

        // Fundamental + slight stereo-warmth detuned double + soft 2nd harmonic
        const o1 = ctx.createOscillator();
        o1.type = 'sine'; o1.frequency.setValueAtTime(freq, startT);

        const o2 = ctx.createOscillator();
        o2.type = 'sine'; o2.frequency.setValueAtTime(freq * 1.0018, startT);
        const g2 = ctx.createGain(); g2.gain.value = 0.42;

        const o3 = ctx.createOscillator();
        o3.type = 'triangle'; o3.frequency.setValueAtTime(freq * 2.0, startT);
        const lp3 = ctx.createBiquadFilter(); lp3.type = 'lowpass'; lp3.frequency.value = Math.min(4800, freq * 3.2);
        const g3 = ctx.createGain();
        g3.gain.setValueAtTime(warmth, startT);
        g3.gain.exponentialRampToValueAtTime(0.001, startT + dur * 0.42);

        o1.connect(out);
        o2.connect(g2); g2.connect(out);
        o3.connect(lp3); lp3.connect(g3); g3.connect(out);

        out.connect(dryDest);
        if (wetDest) out.connect(wetDest);

        o1.start(startT); o1.stop(startT + dur + 0.03);
        o2.start(startT); o2.stop(startT + dur + 0.03);
        o3.start(startT); o3.stop(startT + dur + 0.03);
    }

    // Play physical modal resonator (for real brushed steel, ceramic cup, glass bottle — ZERO water drop!)
    function playModalHit(ctx, dryDest, wetDest, whiteBuf, startT, partials, strikeFreq, strikeGain) {
        // Short physical contact impulse (2-5ms)
        const ns = ctx.createBufferSource(); ns.buffer = whiteBuf;
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = strikeFreq; bp.Q.value = 1.3;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.0001, startT);
        ng.gain.linearRampToValueAtTime(strikeGain, startT + 0.0015);
        ng.gain.exponentialRampToValueAtTime(0.0005, startT + 0.012);
        ns.connect(bp); bp.connect(ng); ng.connect(dryDest);
        if (wetDest) ng.connect(wetDest);
        ns.start(startT, Math.random() * 0.4, 0.02);

        // Fixed-frequency damped modal resonators
        partials.forEach(([f, amp, decay]) => {
            const o = ctx.createOscillator();
            o.type = 'sine';
            o.frequency.setValueAtTime(f, startT);
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.0001, startT);
            g.gain.linearRampToValueAtTime(amp, startT + 0.0025);
            g.gain.exponentialRampToValueAtTime(0.0004, startT + decay);
            o.connect(g); g.connect(dryDest);
            if (wetDest) g.connect(wetDest);
            o.start(startT); o.stop(startT + decay + 0.02);
        });
    }

    // =========================================================================
    // PROCEDURAL CINEMA FOLEY SYNTHESIS (ZERO WATER-DROP CHIRPS!)
    // =========================================================================
    function synthCue(ctx, dest, kind, t, packKey, pitchMul = 1.0) {
        const res = getCtxResources(ctx, packKey);
        ensureReverbRoute(res.rev, dest);
        const wet = res.rev.conv;
        const isWood = packKey === 'asmr_wood';
        const isSteel = packKey === 'steel_civic';
        const m = Math.max(0.75, Math.min(1.4, pitchMul || 1.0));

        // 1. TACTILE HAPTIC TICK (Leica / Apple Digital Crown / Anodized Detent — NO pitch sweep!)
        if (kind === 'tick') {
            if (isSteel) {
                playModalHit(ctx, dest, wet, res.whiteBuf, t, [
                    [920 * m, 0.16, 0.022],
                    [2340 * m, 0.11, 0.016]
                ], 4200 * m, 0.34);
            } else if (isWood) {
                playModalHit(ctx, dest, wet, res.whiteBuf, t, [
                    [210 * m, 0.24, 0.026],
                    [610 * m, 0.14, 0.018]
                ], 2200 * m, 0.28);
            } else {
                // Apple Tactile & Felt: crisp matte keycap / leather snap
                playModalHit(ctx, dest, wet, res.whiteBuf, t, [
                    [285 * m, 0.20, 0.020],
                    [840 * m, 0.10, 0.014]
                ], 3400 * m, 0.30);
            }
            return;
        }

        // 2. VELVET CINEMA SUB-IMPACT (Warm saturated bass + felt/stone transient + room bloom)
        if (kind === 'impact') {
            const sat = makeSaturator(ctx, res.satCurve);
            sat.connect(dest);

            const sub = ctx.createOscillator(), sg = ctx.createGain();
            sub.type = 'sine';
            sub.frequency.setValueAtTime(isSteel ? 66 : (isWood ? 54 : 60), t);
            sub.frequency.exponentialRampToValueAtTime(34, t + 0.42);
            sg.gain.setValueAtTime(0.0001, t);
            sg.gain.linearRampToValueAtTime(0.62, t + 0.012);
            sg.gain.exponentialRampToValueAtTime(0.0008, t + 0.56);
            sub.connect(sg); sg.connect(sat);
            sub.start(t); sub.stop(t + 0.60);

            // Soft felt/concrete muted thud (low-passed noise burst)
            const ns = ctx.createBufferSource(); ns.buffer = res.pinkBuf;
            const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
            lp.frequency.setValueAtTime(isSteel ? 720 : 340, t);
            lp.frequency.exponentialRampToValueAtTime(110, t + 0.28);
            const ng = ctx.createGain();
            ng.gain.setValueAtTime(0.0001, t);
            ng.gain.linearRampToValueAtTime(0.42, t + 0.008);
            ng.gain.exponentialRampToValueAtTime(0.0008, t + 0.32);
            ns.connect(lp); lp.connect(ng); ng.connect(dest); ng.connect(wet);
            ns.start(t, 0.1, 0.36);
            return;
        }

        // 3. SILKY AIR / HARDCOVER BOOK WHOOSH (Zero whistle, wide stereo breath)
        if (kind === 'whoosh') {
            const ns = ctx.createBufferSource(); ns.buffer = res.pinkBuf;
            const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.82;
            bp.frequency.setValueAtTime(isWood ? 280 : 360, t);
            bp.frequency.exponentialRampToValueAtTime(isWood ? 960 : 1380, t + 0.11);
            bp.frequency.exponentialRampToValueAtTime(300, t + 0.30);
            const ng = ctx.createGain();
            ng.gain.setValueAtTime(0.0001, t);
            ng.gain.linearRampToValueAtTime(0.46, t + 0.10);
            ng.gain.exponentialRampToValueAtTime(0.0008, t + 0.33);
            ns.connect(bp); bp.connect(ng); ng.connect(dest); ng.connect(wet);
            ns.start(t, 0.2, 0.38);

            // Subtle warm air pressure body
            const sub = ctx.createOscillator(), sg = ctx.createGain();
            sub.type = 'sine'; sub.frequency.setValueAtTime(105, t);
            sg.gain.setValueAtTime(0.0001, t);
            sg.gain.linearRampToValueAtTime(0.14, t + 0.09);
            sg.gain.exponentialRampToValueAtTime(0.0006, t + 0.25);
            sub.connect(sg); sg.connect(dest);
            sub.start(t); sub.stop(t + 0.28);
            return;
        }

        // 4. LUXURY STAMP / ESPRESSO CERAMIC LOCK (QUARDS signature tactile moment)
        if (kind === 'stamp') {
            // Stage 1: Heavy leather/brass mechanical thock (NO pitch sweep!)
            playModalHit(ctx, dest, wet, res.whiteBuf, t, [
                [158, 0.36, 0.048],
                [460, 0.16, 0.025],
                [1420, 0.09, 0.018]
            ], 2900, 0.36);

            // Stage 2: Warm porcelain/Rhodes confirmation shimmer (+28ms)
            const root = isWood ? 523.25 : 659.25; // C5 or E5
            playAcousticNote(ctx, dest, wet, root, t + 0.028, 0.48, 0.17, 0.18);
            playAcousticNote(ctx, dest, wet, root * 1.498, t + 0.068, 0.56, 0.15, 0.14);
            return;
        }

        // 5. GALVANIZED STEEL RING & BOTTLE SETTLE (ReBelt P3 realistic modal foley)
        if (kind === 'clink') {
            // Hollow bottle body settle (warm air thump)
            playModalHit(ctx, dest, wet, res.whiteBuf, t, [
                [215, 0.28, 0.055],
                [435, 0.14, 0.042]
            ], 1650, 0.26);
            // Galvanized steel ring gentle resonance (+34ms)
            playModalHit(ctx, dest, wet, res.whiteBuf, t + 0.034, [
                [692,  0.14, 0.15],
                [1485, 0.11, 0.12],
                [2640, 0.08, 0.09],
                [4120, 0.05, 0.06]
            ], 4800, 0.24);
            return;
        }

        // 6. 76MM GALVANIZED POLE CLAMP LOCK (Two-stage precision steel bolt)
        if (kind === 'metal') {
            // Latch catch
            playModalHit(ctx, dest, wet, res.whiteBuf, t, [
                [540, 0.22, 0.035],
                [1890, 0.14, 0.028]
            ], 4400, 0.34);
            // Solid pole lock (+52ms)
            playModalHit(ctx, dest, wet, res.whiteBuf, t + 0.052, [
                [132,  0.34, 0.075],
                [620,  0.16, 0.11],
                [1360, 0.11, 0.085],
                [2920, 0.07, 0.055]
            ], 3600, 0.38);
            return;
        }

        // 7. iOS VELVET GLASS / MARIMBA NOTIFICATION
        if (kind === 'push') {
            const notes = isWood ? [587.33, 880.0] : [783.99, 1174.66]; // D5-A5 or G5-D6
            playModalHit(ctx, dest, wet, res.whiteBuf, t, [[310, 0.10, 0.016]], 2800, 0.14);
            playAcousticNote(ctx, dest, wet, notes[0], t, 0.34, 0.20, 0.16);
            playAcousticNote(ctx, dest, wet, notes[1], t + 0.068, 0.46, 0.19, 0.12);
            return;
        }

        // 8. CRYSTAL WALLET / NORDIC MARIMBA CONFIRM (Replaces harsh Repont beep too!)
        if (kind === 'ding' || kind === 'beep') {
            if (isSteel || kind === 'beep') {
                // Clean Nordic ceramic/marimba confirm (ZERO harsh 1480Hz scanner beep!)
                playModalHit(ctx, dest, wet, res.whiteBuf, t, [[523.25, 0.16, 0.04]], 2600, 0.18);
                playAcousticNote(ctx, dest, wet, 523.25, t, 0.30, 0.22, 0.20);
                playAcousticNote(ctx, dest, wet, 783.99, t + 0.065, 0.42, 0.20, 0.16);
            } else {
                // Luxury Apple Pay / Hotel Crystal Shimmer (E5 -> B5 + airy halo)
                const base = isWood ? 587.33 : 659.25;
                playAcousticNote(ctx, dest, wet, base, t, 0.46, 0.19, 0.16);
                playAcousticNote(ctx, dest, wet, base * 1.498, t + 0.075, 0.62, 0.20, 0.14);
                playAcousticNote(ctx, dest, wet, base * 2.245, t + 0.115, 0.54, 0.08, 0.08);
            }
            return;
        }

        // 9. WARM FELT PIANO / AMBIENT RESOLUTION SWELL
        if (kind === 'rise' || kind === 'chime') {
            const chord = isSteel
                ? [293.66, 440.0, 587.33, 659.25]   // D4 A4 D5 E5 (Nordic open)
                : isWood
                    ? [220.0, 329.63, 493.88, 659.25] // A3 E4 B4 E5 (Cozy warm)
                    : [293.66, 440.0, 659.25, 739.99]; // D4 A4 E5 F#5 (Luminous gold)
            chord.forEach((f, idx) => {
                playAcousticNote(ctx, dest, wet, f, t + idx * 0.058, 0.68, idx === 0 ? 0.14 : 0.12, 0.15);
            });
            return;
        }

        // 10. AUTHENTIC CRISP PAPER / RECEIPT / BAG RUSTLE
        if (kind === 'rustle') {
            const flakes = [
                { dt: 0.000, f: 2600, d: 0.042, g: 0.28 },
                { dt: 0.036, f: 4400, d: 0.052, g: 0.34 },
                { dt: 0.082, f: 3300, d: 0.048, g: 0.26 },
                { dt: 0.126, f: 5200, d: 0.055, g: 0.22 }
            ];
            flakes.forEach((fl, idx) => {
                const ns = ctx.createBufferSource(); ns.buffer = res.whiteBuf;
                const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
                bp.frequency.value = fl.f; bp.Q.value = 1.65;
                const g = ctx.createGain();
                g.gain.setValueAtTime(0.0001, t + fl.dt);
                g.gain.linearRampToValueAtTime(fl.g, t + fl.dt + 0.008);
                g.gain.exponentialRampToValueAtTime(0.0006, t + fl.dt + fl.d);
                ns.connect(bp); bp.connect(g); g.connect(dest); g.connect(wet);
                ns.start(t + fl.dt, 0.11 * idx + 0.03, fl.d + 0.02);
            });
            return;
        }
    }

    // =========================================================================
    // CUSTOM USER SFX REGISTRY (Per-Brand Slots + Auto-Load from assets/sfx/<brand>/)
    // =========================================================================
    const stateByBrand = {};

    function getBrandState(brand) {
        const b = (brand || 'quards').toLowerCase();
        if (!stateByBrand[b]) {
            const defaultPack = b === 'rebelt' ? 'steel_civic' : 'apple_tactile';
            let savedPack = defaultPack;
            try {
                const sp = localStorage.getItem(`sound_studio_pack_${b}`);
                if (sp && PACKS[sp]) savedPack = sp;
            } catch (_) {}
            stateByBrand[b] = {
                brand: b,
                pack: savedPack,
                // slot -> { name, arrayBuffer, decodedLive: AudioBuffer|null, source: 'folder'|'upload' }
                customSlots: {},
                loadedFolder: false
            };
        }
        return stateByBrand[b];
    }

    function normalizeSlot(kind) {
        if (kind === 'beep') return 'ding';
        if (kind === 'chime') return 'rise';
        return kind;
    }

    async function loadFolderCustomSfx(brand) {
        const st = getBrandState(brand);
        if (st.loadedFolder) return st.customSlots;
        st.loadedFolder = true;
        try {
            const res = await fetch(`/api/sfx/list?brand=${encodeURIComponent(st.brand)}`);
            if (!res.ok) return st.customSlots;
            const data = await res.json();
            const files = data.files || {};
            for (const [slot, info] of Object.entries(files)) {
                try {
                    const fr = await fetch(info.url);
                    if (!fr.ok) continue;
                    const ab = await fr.arrayBuffer();
                    st.customSlots[slot] = {
                        name: info.filename,
                        arrayBuffer: ab,
                        decodedLive: null,
                        source: 'folder'
                    };
                } catch (_) {}
            }
        } catch (_) {}
        return st.customSlots;
    }

    async function setCustomSlotFile(brand, slot, file, liveCtx) {
        const st = getBrandState(brand);
        const ab = await file.arrayBuffer();
        let decodedLive = null;
        if (liveCtx) {
            try { decodedLive = await liveCtx.decodeAudioData(ab.slice(0)); } catch (_) {}
        }
        st.customSlots[slot] = {
            name: file.name,
            arrayBuffer: ab,
            decodedLive,
            source: 'upload'
        };
        return st.customSlots[slot];
    }

    function clearCustomSlot(brand, slot) {
        const st = getBrandState(brand);
        delete st.customSlots[slot];
    }

    function playCustomBuffer(ctx, dest, buf, t, pitchMul = 1.0) {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        if (pitchMul && Math.abs(pitchMul - 1.0) > 0.02) {
            src.playbackRate.value = Math.max(0.85, Math.min(1.2, pitchMul));
        }
        const g = ctx.createGain();
        g.gain.value = 0.92;
        src.connect(g); g.connect(dest);
        src.start(t);
    }

    // Live playback helper
    function triggerLive(brand, ctx, dest, kind, pitchMul = 1.0) {
        if (!ctx || !dest) return;
        const st = getBrandState(brand);
        const slot = normalizeSlot(kind);
        const custom = st.customSlots[slot] || st.customSlots[kind];
        const now = ctx.currentTime + 0.002;

        if (custom && custom.arrayBuffer) {
            if (custom.decodedLive) {
                playCustomBuffer(ctx, dest, custom.decodedLive, now, pitchMul);
                return;
            }
            // Decode lazily on first play, and fall back to synth only if decode fails
            ctx.decodeAudioData(custom.arrayBuffer.slice(0)).then(buf => {
                custom.decodedLive = buf;
                playCustomBuffer(ctx, dest, buf, ctx.currentTime + 0.002, pitchMul);
            }).catch(() => {
                synthCue(ctx, dest, kind, ctx.currentTime + 0.002, st.pack, pitchMul);
            });
            return;
        }

        synthCue(ctx, dest, kind, now, st.pack, pitchMul);
    }

    // Deterministic OfflineAudioContext preparation & scheduling (for MP4 Exporter!)
    async function prepareOfflineCustomBuffers(brand, offlineCtx) {
        const st = getBrandState(brand);
        const decodedMap = {};
        for (const [slot, item] of Object.entries(st.customSlots)) {
            if (!item || !item.arrayBuffer) continue;
            try {
                decodedMap[slot] = await offlineCtx.decodeAudioData(item.arrayBuffer.slice(0));
            } catch (e) {
                console.warn(`Custom SFX decode failed for ${slot}:`, e);
            }
        }
        return decodedMap;
    }

    function scheduleOfflineCue(brand, offlineCtx, dest, decodedMap, cue) {
        const st = getBrandState(brand);
        const t = Math.max(0.005, cue.t);
        const kind = cue.kind;
        const slot = normalizeSlot(kind);
        const customBuf = (decodedMap && (decodedMap[slot] || decodedMap[kind])) || null;
        if (customBuf) {
            playCustomBuffer(offlineCtx, dest, customBuf, t, cue.arg || 1.0);
        } else {
            synthCue(offlineCtx, dest, kind, t, st.pack, cue.arg || 1.0);
        }
    }

    // =========================================================================
    // MOUNTABLE COLLAPSIBLE STUDIO UI (Pack Selector + Audition + Custom Upload)
    // =========================================================================
    function mountStudioUI(opts) {
        const brand = (opts.brand || 'quards').toLowerCase();
        const container = document.getElementById(opts.containerId);
        if (!container) return;
        const st = getBrandState(brand);
        const slots = BRAND_SLOTS[brand] || BRAND_SLOTS.quards;

        const accent = brand === 'rebelt' ? '#4ADE80' : '#E5C97B';
        const border = brand === 'rebelt' ? 'rgba(74, 222, 128, 0.24)' : 'rgba(212, 175, 55, 0.24)';

        container.innerHTML = `
            <div style="display:flex; flex-direction:column; gap:8px;">
                <div>
                    <div style="font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:0.8px; color:rgba(255,255,255,0.62); margin-bottom:4px;">Esztétikus Hangcsomag (Zéró csöpögés)</div>
                    <select id="ss-pack-${brand}" style="width:100%; padding:8px 10px; border-radius:9px; background:#141210; color:#F4EFE6; border:1px solid ${border}; font-size:11.5px;">
                        ${Object.entries(PACKS).map(([k, p]) => `<option value="${k}" ${st.pack === k ? 'selected' : ''}>${p.name}</option>`).join('')}
                    </select>
                </div>
                <div style="font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:0.8px; color:rgba(255,255,255,0.62); margin-top:2px;">
                    Hangeffektek (▶ Hallgasd meg · 📂 Saját csere)
                </div>
                <div id="ss-slots-${brand}" style="display:flex; flex-direction:column; gap:5px;"></div>
                <div style="font-size:10px; line-height:1.45; color:rgba(255,255,255,0.58); background:rgba(255,255,255,0.03); border:1px dashed ${border}; border-radius:8px; padding:7px 9px;">
                    💡 <strong>Mappa tipp:</strong> Ha bemásolsz fájlokat a <code>assets/sfx/${brand}/</code> mappába (pl. <code>whoosh.mp3</code>, <code>tick.wav</code>, <code>impact.mp3</code>), automatikusan betöltődnek és az <strong>MP4 exportba</strong> is belekerülnek!
                </div>
            </div>
        `;

        const packSel = document.getElementById(`ss-pack-${brand}`);
        packSel.addEventListener('change', () => {
            st.pack = packSel.value;
            try { localStorage.setItem(`sound_studio_pack_${brand}`, st.pack); } catch (_) {}
            // Audition pack immediately with a crisp signature cue
            const live = opts.getLiveAudio();
            if (live && live.ctx && live.dest) {
                triggerLive(brand, live.ctx, live.dest, brand === 'rebelt' ? 'clink' : 'stamp', 1.0);
            }
        });

        const listEl = document.getElementById(`ss-slots-${brand}`);

        function renderSlotRows() {
            listEl.innerHTML = '';
            slots.forEach(s => {
                const custom = st.customSlots[s.slot];
                const row = document.createElement('div');
                row.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:6px; padding:6px 8px; border-radius:8px; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.08);';

                const info = document.createElement('div');
                info.style.cssText = 'min-width:0; flex:1;';
                info.innerHTML = `
                    <div style="font-size:11px; font-weight:600; color:#F4EFE6; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${s.label}</div>
                    <div style="font-size:9.5px; color:${custom ? accent : 'rgba(255,255,255,0.48)'}; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                        ${custom ? `✓ Saját: ${custom.name}` : s.desc}
                    </div>
                `;

                const actions = document.createElement('div');
                actions.style.cssText = 'display:flex; align-items:center; gap:4px; flex-shrink:0;';

                const btnPlay = document.createElement('button');
                btnPlay.type = 'button';
                btnPlay.title = 'Belehallgatás';
                btnPlay.textContent = '▶';
                btnPlay.style.cssText = `cursor:pointer; border:1px solid ${border}; background:rgba(255,255,255,0.05); color:${accent}; border-radius:6px; padding:3px 7px; font-size:10px; font-weight:700;`;
                btnPlay.addEventListener('click', () => {
                    const live = opts.getLiveAudio();
                    if (live && live.ctx && live.dest) {
                        triggerLive(brand, live.ctx, live.dest, s.slot, 1.0);
                    }
                });

                const fileIn = document.createElement('input');
                fileIn.type = 'file';
                fileIn.accept = 'audio/*';
                fileIn.style.display = 'none';
                fileIn.addEventListener('change', async (e) => {
                    const f = e.target.files && e.target.files[0];
                    if (!f) return;
                    const live = opts.getLiveAudio();
                    await setCustomSlotFile(brand, s.slot, f, live && live.ctx);
                    renderSlotRows();
                    if (live && live.ctx && live.dest) {
                        triggerLive(brand, live.ctx, live.dest, s.slot, 1.0);
                    }
                });

                const btnUp = document.createElement('button');
                btnUp.type = 'button';
                btnUp.title = 'Saját hang feltöltése (.mp3 / .wav / .m4a)';
                btnUp.textContent = '📂';
                btnUp.style.cssText = 'cursor:pointer; border:1px solid rgba(255,255,255,0.14); background:rgba(255,255,255,0.04); color:#F4EFE6; border-radius:6px; padding:3px 6px; font-size:10px;';
                btnUp.addEventListener('click', () => fileIn.click());

                actions.appendChild(btnPlay);
                actions.appendChild(btnUp);
                actions.appendChild(fileIn);

                if (custom) {
                    const btnReset = document.createElement('button');
                    btnReset.type = 'button';
                    btnReset.title = 'Visszaállítás beépített hangra';
                    btnReset.textContent = '↺';
                    btnReset.style.cssText = 'cursor:pointer; border:1px solid rgba(239,68,68,0.35); background:rgba(239,68,68,0.12); color:#FCA5A5; border-radius:6px; padding:3px 6px; font-size:10px; font-weight:700;';
                    btnReset.addEventListener('click', () => {
                        clearCustomSlot(brand, s.slot);
                        renderSlotRows();
                    });
                    actions.appendChild(btnReset);
                }

                row.appendChild(info);
                row.appendChild(actions);
                listEl.appendChild(row);
            });
        }

        renderSlotRows();
        loadFolderCustomSfx(brand).then(() => renderSlotRows());
    }

    window.SoundStudio = {
        PACKS,
        BRAND_SLOTS,
        getBrandState,
        loadFolderCustomSfx,
        setCustomSlotFile,
        clearCustomSlot,
        triggerLive,
        prepareOfflineCustomBuffers,
        scheduleOfflineCue,
        mountStudioUI
    };
})();
