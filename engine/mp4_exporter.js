/**
 * Deterministic Zero-Drop MP4 Renderer (Apple 30fps Standard + OfflineAudioContext 48kHz Stereo WAV)
 * Eliminates real-time MediaRecorder frame drops, VP9 blur, and audio/video drift!
 */
(function () {
    function encodeAudioBufferToWav(buffer) {
        const numCh = buffer.numberOfChannels;
        const sampleRate = buffer.sampleRate;
        const numSamples = buffer.length;
        const bytesPerSample = 2;
        const blockAlign = numCh * bytesPerSample;
        const dataSize = numSamples * blockAlign;
        const ab = new ArrayBuffer(44 + dataSize);
        const view = new DataView(ab);

        function writeStr(off, s) {
            for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
        }

        writeStr(0, 'RIFF');
        view.setUint32(4, 36 + dataSize, true);
        writeStr(8, 'WAVE');
        writeStr(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, numCh, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * blockAlign, true);
        view.setUint16(32, blockAlign, true);
        view.setUint16(34, 16, true);
        writeStr(36, 'data');
        view.setUint32(40, dataSize, true);

        const chData = [];
        for (let c = 0; c < numCh; c++) chData.push(buffer.getChannelData(c));
        let pos = 44;
        for (let i = 0; i < numSamples; i++) {
            for (let c = 0; c < numCh; c++) {
                let s = Math.max(-1, Math.min(1, chData[c][i]));
                view.setInt16(pos, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
                pos += 2;
            }
        }
        return new Blob([ab], { type: 'audio/wav' });
    }

    function canvasToJpegBytes(canvas, quality = 0.93) {
        return new Promise((resolve, reject) => {
            canvas.toBlob(blob => {
                if (!blob) return reject(new Error('canvas.toBlob failed'));
                blob.arrayBuffer().then(buf => resolve(new Uint8Array(buf))).catch(reject);
            }, 'image/jpeg', quality);
        });
    }

    function packFrameBatch(items) {
        let total = 0;
        for (const it of items) total += 8 + it.bytes.length;
        const out = new Uint8Array(total);
        const dv = new DataView(out.buffer);
        let off = 0;
        for (const it of items) {
            dv.setUint32(off, it.idx, true);
            dv.setUint32(off + 4, it.bytes.length, true);
            off += 8;
            out.set(it.bytes, off);
            off += it.bytes.length;
        }
        return out;
    }

    async function scheduleOfflineVoice(offlineCtx, dest, voiceUrl, voiceDelaySec = 0) {
        if (!voiceUrl) return;
        try {
            const r = await fetch(voiceUrl);
            if (!r.ok) return;
            const ab = await r.arrayBuffer();
            const decoded = await offlineCtx.decodeAudioData(ab);
            const src = offlineCtx.createBufferSource();
            src.buffer = decoded;
            const hpf = offlineCtx.createBiquadFilter(); hpf.type = 'highpass'; hpf.frequency.value = 85;
            const warm = offlineCtx.createBiquadFilter(); warm.type = 'lowshelf'; warm.frequency.value = 210; warm.gain.value = 2.6;
            const presence = offlineCtx.createBiquadFilter(); presence.type = 'peaking'; presence.frequency.value = 3200; presence.Q.value = 1.1; presence.gain.value = 2.2;
            const comp = offlineCtx.createDynamicsCompressor();
            comp.threshold.value = -18; comp.knee.value = 12; comp.ratio.value = 3.2; comp.attack.value = 0.006; comp.release.value = 0.14;
            const gain = offlineCtx.createGain(); gain.gain.value = 1.12;
            src.connect(hpf); hpf.connect(warm); warm.connect(presence); presence.connect(comp); comp.connect(gain); gain.connect(dest);
            src.start(Math.max(0, Number(voiceDelaySec) || 0));
        } catch (e) {
            console.warn('Offline voice decode skipped:', e);
        }
    }

    function createOfflineNoise(ctx) {
        const len = Math.floor(ctx.sampleRate * 1.2);
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = buf.getChannelData(0);
        let b0 = 0, b1 = 0, b2 = 0;
        for (let i = 0; i < len; i++) {
            const w = Math.random() * 2 - 1;
            b0 = 0.997 * b0 + w * 0.029;
            b1 = 0.985 * b1 + w * 0.032;
            b2 = 0.950 * b2 + w * 0.048;
            d[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + w * 0.18) * 1.4));
        }
        return buf;
    }

    function scheduleGenericSfx(ctx, sfxGain, noiseBuf, cue) {
        const t = Math.max(0.005, cue.t);
        const k = cue.kind;
        const mul = cue.arg || 1.0;

        if (k === 'tick') {
            const o = ctx.createOscillator(), g = ctx.createGain();
            o.type = 'triangle';
            o.frequency.setValueAtTime(1650 * mul, t);
            o.frequency.exponentialRampToValueAtTime(280 * mul, t + 0.024);
            g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(0.30, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.034);
            o.connect(g); g.connect(sfxGain); o.start(t); o.stop(t + 0.04);
        } else if (k === 'impact') {
            const sub = ctx.createOscillator(), sg = ctx.createGain();
            sub.type = 'sine'; sub.frequency.setValueAtTime(84, t); sub.frequency.exponentialRampToValueAtTime(28, t + 0.58);
            sg.gain.setValueAtTime(0.001, t); sg.gain.linearRampToValueAtTime(0.68, t + 0.014); sg.gain.exponentialRampToValueAtTime(0.001, t + 0.72);
            sub.connect(sg); sg.connect(sfxGain); sub.start(t); sub.stop(t + 0.75);

            const ns = ctx.createBufferSource(); ns.buffer = noiseBuf;
            const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(1200, t); lp.frequency.exponentialRampToValueAtTime(180, t + 0.42);
            const ng = ctx.createGain(); ng.gain.setValueAtTime(0.001, t); ng.gain.linearRampToValueAtTime(0.24, t + 0.015); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
            ns.connect(lp); lp.connect(ng); ng.connect(sfxGain); ns.start(t); ns.stop(t + 0.48);
        } else if (k === 'whoosh') {
            const ns = ctx.createBufferSource(); ns.buffer = noiseBuf;
            const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.6;
            bp.frequency.setValueAtTime(240, t); bp.frequency.exponentialRampToValueAtTime(2200, t + 0.12); bp.frequency.exponentialRampToValueAtTime(320, t + 0.30);
            const ng = ctx.createGain(); ng.gain.setValueAtTime(0.001, t); ng.gain.linearRampToValueAtTime(0.42, t + 0.10); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
            ns.connect(bp); bp.connect(ng); ng.connect(sfxGain); ns.start(t); ns.stop(t + 0.35);
        } else if (k === 'ding' || k === 'beep') {
            const freqs = k === 'beep' ? [1480] : [1318.51, 1975.53];
            freqs.forEach((f, i) => {
                const o = ctx.createOscillator(), g = ctx.createGain();
                o.type = 'sine'; o.frequency.setValueAtTime(f, t + i * 0.085);
                g.gain.setValueAtTime(0.001, t + i * 0.085); g.gain.linearRampToValueAtTime(0.26, t + i * 0.085 + 0.008);
                g.gain.exponentialRampToValueAtTime(0.0008, t + i * 0.085 + (k === 'beep' ? 0.14 : 0.52));
                o.connect(g); g.connect(sfxGain); o.start(t + i * 0.085); o.stop(t + i * 0.085 + 0.55);
            });
        } else if (k === 'stamp' || k === 'clink') {
            const o1 = ctx.createOscillator(), g1 = ctx.createGain();
            o1.type = 'sine'; o1.frequency.setValueAtTime(k === 'clink' ? 1420 : 380, t);
            o1.frequency.exponentialRampToValueAtTime(k === 'clink' ? 880 : 95, t + 0.07);
            g1.gain.setValueAtTime(0.38, t); g1.gain.exponentialRampToValueAtTime(0.001, t + 0.10);
            o1.connect(g1); g1.connect(sfxGain); o1.start(t); o1.stop(t + 0.12);
            const o2 = ctx.createOscillator(), g2 = ctx.createGain();
            o2.type = 'sine'; o2.frequency.setValueAtTime(1318.5, t + 0.025);
            g2.gain.setValueAtTime(0.18, t + 0.025); g2.gain.exponentialRampToValueAtTime(0.0008, t + 0.42);
            o2.connect(g2); g2.connect(sfxGain); o2.start(t + 0.025); o2.stop(t + 0.45);
        } else if (k === 'push') {
            [783.99, 1174.66].forEach((f, i) => {
                const o = ctx.createOscillator(), g = ctx.createGain();
                o.type = 'sine'; o.frequency.setValueAtTime(f, t + i * 0.062);
                g.gain.setValueAtTime(0.24, t + i * 0.062); g.gain.exponentialRampToValueAtTime(0.0008, t + i * 0.062 + 0.28);
                o.connect(g); g.connect(sfxGain); o.start(t + i * 0.062); o.stop(t + i * 0.062 + 0.30);
            });
        } else if (k === 'rise' || k === 'chime') {
            [440, 659.25, 987.77].forEach((f, i) => {
                const o = ctx.createOscillator(), g = ctx.createGain();
                o.type = 'sine'; o.frequency.setValueAtTime(f, t + i * 0.055);
                g.gain.setValueAtTime(0.15, t + i * 0.055); g.gain.exponentialRampToValueAtTime(0.0008, t + i * 0.055 + 0.46);
                o.connect(g); g.connect(sfxGain); o.start(t + i * 0.055); o.stop(t + i * 0.055 + 0.50);
            });
        } else if (k === 'rustle') {
            const ns = ctx.createBufferSource(); ns.buffer = noiseBuf;
            const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3200; bp.Q.value = 1.6;
            const g = ctx.createGain(); g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(0.28, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
            ns.connect(bp); bp.connect(g); g.connect(sfxGain); ns.start(t); ns.stop(t + 0.18);
        }
    }

    async function renderOfflineAudioWav(duration, sfxEnabled, sfxCues, voiceUrl, brand = 'quards', voiceDelaySec = 0) {
        let wavBlob = new Blob([]);
        try {
            const sr = 48000;
            const offlineCtx = new OfflineAudioContext(2, Math.ceil((duration + 0.35) * sr), sr);
            const master = offlineCtx.createGain(); master.gain.value = 0.94;
            const lim = offlineCtx.createDynamicsCompressor();
            lim.threshold.value = -5; lim.ratio.value = 6; lim.attack.value = 0.003; lim.release.value = 0.08;
            master.connect(lim); lim.connect(offlineCtx.destination);

            const sfxBus = offlineCtx.createGain();
            sfxBus.gain.value = voiceUrl ? 0.46 : 0.84;
            sfxBus.connect(master);

            if (sfxEnabled !== false) {
                if (window.SoundStudio) {
                    const customBufs = await window.SoundStudio.prepareOfflineCustomBuffers(brand, offlineCtx);
                    for (const cue of sfxCues) {
                        window.SoundStudio.scheduleOfflineCue(brand, offlineCtx, sfxBus, customBufs, cue);
                    }
                } else {
                    const noiseBuf = createOfflineNoise(offlineCtx);
                    for (const cue of sfxCues) scheduleGenericSfx(offlineCtx, sfxBus, noiseBuf, cue);
                }
            }
            if (voiceUrl) {
                await scheduleOfflineVoice(offlineCtx, master, voiceUrl, voiceDelaySec);
            }
            const rendered = await offlineCtx.startRendering();
            wavBlob = encodeAudioBufferToWav(rendered);
        } catch (e) {
            console.warn('OfflineAudioContext fallback:', e);
        }
        return wavBlob;
    }

    async function getCandidateH264Configs(width, height, fps) {
        if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return [];
        // Tier 1: Hardware High 4.2 (~19s total, razor sharp)
        // Tier 2: Software Baseline 4.2 (OpenH264 native profile — never stalls like software High!)
        // Tier 3: Hardware Main / Software Main fallback
        const candidates = [
            { codec: 'avc1.64002a', hardwareAcceleration: 'prefer-hardware' },
            { codec: 'avc1.42e02a', hardwareAcceleration: 'prefer-software' },
            { codec: 'avc1.4d002a', hardwareAcceleration: 'no-preference' }
        ];
        const supported = [];
        for (const c of candidates) {
            const cfg = {
                codec: c.codec,
                width,
                height,
                bitrate: 9_500_000,
                framerate: fps,
                latencyMode: 'realtime',
                avc: { format: 'annexb' },
                hardwareAcceleration: c.hardwareAcceleration
            };
            try {
                const sup = await VideoEncoder.isConfigSupported(cfg);
                if (sup && sup.supported) supported.push(cfg);
            } catch (_) {}
        }
        return supported;
    }

    function triggerDownload(mp4Blob, outName) {
        const url = URL.createObjectURL(mp4Blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = outName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
    }

    window.renderDeterministicMP4 = async function (opts) {
        const fps = opts.fps || 30;
        const duration = Math.max(2, opts.duration || 16);
        const totalFrames = Math.ceil(duration * fps);
        const outName = opts.outName || 'studio_export.mp4';
        const onProgress = opts.onProgress || (() => {});
        const W = opts.canvas.width;
        const H = opts.canvas.height;
        const t0 = performance.now();

        onProgress(0, 'H.264 kódoló indítása...');

        // FAST ZERO-COPY PATH: 3-tier cascading WebCodecs VideoEncoder (~19-25s total, 0 dropped frames!)
        const h264Configs = await getCandidateH264Configs(W, H, fps);
        for (const h264Cfg of h264Configs) {
            try {
                const chunks = [];
                let encError = null;
                const encoder = new VideoEncoder({
                    output(chunk) {
                        const buf = new Uint8Array(chunk.byteLength);
                        chunk.copyTo(buf);
                        chunks.push(buf);
                    },
                    error(err) { encError = err; }
                });
                encoder.configure(h264Cfg);

                const sfxCues = [];
                const frameDurUs = Math.round(1_000_000 / fps);
                for (let i = 0; i < totalFrames; i++) {
                    if (encError) throw encError;
                    const t = i / fps;
                    opts.renderFrameAt(t, sfxCues);
                    const vf = new VideoFrame(opts.canvas, {
                        timestamp: Math.round((i * 1_000_000) / fps),
                        duration: frameDurUs
                    });
                    encoder.encode(vf, { keyFrame: i % fps === 0 });
                    vf.close();

                    let queueWaitMs = 0;
                    while (encoder.encodeQueueSize > 16) {
                        if (encError) throw encError;
                        await new Promise(r => setTimeout(r, 10));
                        queueWaitMs += 10;
                        if (queueWaitMs > 3500) {
                            try { encoder.close(); } catch (_) {}
                            throw new Error(`VideoEncoder queue stalled (${h264Cfg.codec}/${h264Cfg.hardwareAcceleration})`);
                        }
                    }
                    if ((i & 1) === 1 || i === totalFrames - 1) {
                        const pct = Math.max(1, Math.round(((i + 1) / totalFrames) * 84));
                        onProgress(pct, `H.264 ${pct}% (${i + 1}/${totalFrames})`);
                        await new Promise(r => setTimeout(r, 0));
                    }
                }
                await encoder.flush();
                encoder.close();
                if (encError) throw encError;

                const frameElapsedSec = (performance.now() - t0) / 1000;
                onProgress(88, '48kHz sztereó hang renderelése...');
                const wavBlob = await renderOfflineAudioWav(duration, opts.sfxEnabled, sfxCues, opts.voiceUrl, opts.brand || 'quards', opts.voiceDelaySec || 0);
                const wavBytes = new Uint8Array(await wavBlob.arrayBuffer());

                let h264Total = 0;
                for (const c of chunks) h264Total += c.byteLength;
                const payload = new Uint8Array(4 + h264Total + wavBytes.byteLength);
                new DataView(payload.buffer).setUint32(0, h264Total, true);
                let off = 4;
                for (const c of chunks) { payload.set(c, off); off += c.byteLength; }
                payload.set(wavBytes, off);

                onProgress(94, 'MP4 csomagolás (faststart)...');
                const muxRes = await fetch(`/api/render/mux-h264?name=${encodeURIComponent(outName)}&fps=${fps}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/octet-stream' },
                    body: payload
                });
                if (!muxRes.ok) throw new Error('MP4 mux failed');
                const mp4Blob = await muxRes.blob();

                const totalSec = (performance.now() - t0) / 1000;
                window.__lastMp4ExportStats = {
                    engine: 'WebCodecs-H264',
                    codec: h264Cfg.codec,
                    accel: h264Cfg.hardwareAcceleration,
                    outName,
                    totalFrames,
                    fps,
                    frameElapsedSec: +frameElapsedSec.toFixed(2),
                    totalElapsedSec: +totalSec.toFixed(2),
                    msPerFrame: +((frameElapsedSec * 1000) / totalFrames).toFixed(1),
                    sizeKB: Math.round(mp4Blob.size / 1024)
                };
                console.log('[MP4 Exporter]', JSON.stringify(window.__lastMp4ExportStats));
                triggerDownload(mp4Blob, outName);
                onProgress(100, `Kész! (${totalSec.toFixed(1)} mp)`);
                return mp4Blob;
            } catch (wcErr) {
                console.warn(`WebCodecs ${h264Cfg.codec}/${h264Cfg.hardwareAcceleration} failed, trying next tier:`, wcErr);
            }
        }

        // FALLBACK PATH: Deterministic JPEG Batch Pipeline
        onProgress(0, 'Render indítása...');
        const startRes = await fetch(`/api/render/start?name=${encodeURIComponent(outName)}&fps=${fps}`, { method: 'POST' });
        if (!startRes.ok) throw new Error('Render server unavailable');
        const { job } = await startRes.json();

        const batchSize = 12;
        let batch = [];
        let pendingUpload = null;
        const sfxCues = [];

        const flushBatch = (items) => {
            const packed = packFrameBatch(items);
            return fetch(`/api/render/batch?job=${encodeURIComponent(job)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/octet-stream' },
                body: packed
            }).then(bRes => {
                if (!bRes.ok) throw new Error('Batch upload failed');
            });
        };

        for (let i = 0; i < totalFrames; i++) {
            const t = i / fps;
            opts.renderFrameAt(t, sfxCues);
            const bytes = await canvasToJpegBytes(opts.canvas, 0.90);
            batch.push({ idx: i, bytes });

            const pct = Math.max(1, Math.round(((i + 1) / totalFrames) * 85));
            onProgress(pct, `Képkockák ${pct}% (${i + 1}/${totalFrames})`);

            if (batch.length >= batchSize || i === totalFrames - 1) {
                if (pendingUpload) await pendingUpload;
                const toSend = batch;
                batch = [];
                pendingUpload = flushBatch(toSend);
                await new Promise(r => setTimeout(r, 0));
            } else if ((i & 3) === 3) {
                await new Promise(r => setTimeout(r, 0));
            }
        }
        if (pendingUpload) await pendingUpload;
        const frameElapsedSec = ((performance.now() - t0) / 1000);

        onProgress(90, 'Hang + MP4 kódolás...');
        const wavBlob = await renderOfflineAudioWav(duration, opts.sfxEnabled, sfxCues, opts.voiceUrl, opts.brand || 'quards', opts.voiceDelaySec || 0);

        onProgress(95, 'H.264 MP4 összefűzés...');
        const finRes = await fetch(`/api/render/finish?job=${encodeURIComponent(job)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'audio/wav' },
            body: wavBlob
        });
        if (!finRes.ok) throw new Error('MP4 finish failed');
        const mp4Blob = await finRes.blob();

        window.__lastMp4ExportStats = {
            engine: 'JPEG-Batch',
            outName,
            totalFrames,
            fps,
            frameElapsedSec: +frameElapsedSec.toFixed(2),
            msPerFrame: +((frameElapsedSec * 1000) / totalFrames).toFixed(1),
            sizeKB: Math.round(mp4Blob.size / 1024)
        };
        console.log('[MP4 Exporter]', JSON.stringify(window.__lastMp4ExportStats));
        triggerDownload(mp4Blob, outName);
        onProgress(100, 'Kész!');
        return mp4Blob;
    };
})();
