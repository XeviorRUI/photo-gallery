/* Bounded, prioritized image decoding. Displayed DOM images own their pixels. */
(function (root) {
  'use strict';
  const cancelled = () => Object.assign(new Error('Image no longer needed'), { name: 'AbortError' });
  function create({ concurrency = 4, maxEntries = 48, maxPixels = 36000000, timeout = 10000,
    foregroundSlots = 1, makeImage = () => new Image(), hidden = () => document.hidden,
    staleGrace = 500, clock = () => (typeof performance === 'undefined' ? Date.now() : performance.now()) } = {}) {
    const jobs = new Map();
    const backgroundLimit = Math.max(1, concurrency - foregroundSlots);
    const queues = new Map(); // FIFO within each numeric priority.
    const ready = new Set(); // Oldest decoded image first.
    let running = 0, pixels = 0, paused = false, cancelledCount = 0;
    function enqueue(job) {
      if (!queues.has(job.priority)) queues.set(job.priority, new Set());
      queues.get(job.priority).add(job);
    }
    function dequeue(job) {
      const queue = queues.get(job.priority);
      queue.delete(job);
      if (!queue.size) queues.delete(job.priority);
    }
    function evict(job) {
      ready.delete(job);
      jobs.delete(job.src);
      pixels -= job.pixels;
    }
    function pump() {
      while (running < concurrency && queues.size) {
        let priority = Infinity;
        for (const level of queues.keys()) priority = Math.min(priority, level);
        if (priority > 0 && (running >= backgroundLimit || paused || hidden())) return;
        const job = queues.get(priority).values().next().value;
        dequeue(job);
        start(job);
      }
    }
    function start(job) {
      running++;
      job.state = 'loading';
      job.staleAt = 0;
      const image = makeImage();
      job.request = image;
      image.decoding = 'async';
      image.fetchPriority = job.priority <= 0 ? 'high' : job.priority >= 2 ? 'low' : 'auto';
      let done = false;
      const finish = (error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        image.onload = image.onerror = null;
        job.request = null;
        job.cancel = null;
        running--;
        if (error) {
          if (jobs.get(job.src) === job) jobs.delete(job.src);
          image.removeAttribute('src');
          job.reject(error);
        } else {
          job.state = 'ready';
          job.pixels = image.naturalWidth * image.naturalHeight;
          ready.add(job);
          pixels += job.pixels;
          job.resolve(image);
          while (ready.size && (ready.size > maxEntries || pixels > maxPixels)) {
            evict(ready.values().next().value);
          }
        }
        pump();
      };
      job.cancel = () => finish(cancelled());
      const timer = setTimeout(() => finish(new Error('Image request timed out')), timeout);
      image.onload = () => {
        if (image.decode) image.decode().then(() => finish(), finish);
        else finish();
      };
      image.onerror = () => finish(new Error('Image unavailable'));
      image.src = job.src;
    }
    function load(src, priority = 1) {
      if (!src) return Promise.reject(new Error('Missing image URL'));
      const existing = jobs.get(src);
      if (existing) {
        if (existing.state === 'queued') dequeue(existing);
        existing.priority = Math.min(existing.priority, priority);
        if (existing.state === 'queued') enqueue(existing);
        if (existing.state === 'ready') { ready.delete(existing); ready.add(existing); }
        if (existing.request && priority <= 0) existing.request.fetchPriority = 'high';
        pump(); return existing.promise;
      }
      const job = { src, priority, state: 'queued' };
      job.promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
      jobs.set(src, job); enqueue(job); pump();
      return job.promise;
    }
    function prune(keep) {
      const now = clock();
      for (const [src, job] of jobs) {
        if (keep.has(src)) { job.staleAt = 0; continue; }
        if (job.state === 'queued') {
          dequeue(job);
          jobs.delete(src); job.reject(cancelled()); continue;
        }
        if (job.state !== 'loading') continue;
        // A recycled wall copy often needs the same URL again, so an orphaned
        // request is kept briefly instead of restarting it from zero bytes.
        if (!job.staleAt) { job.staleAt = now; continue; }
        if (now - job.staleAt >= staleGrace) { cancelledCount++; job.cancel(); }
      }
    }
    function release(src) {
      const job = jobs.get(src);
      if (!job) return false;
      if (job.state === 'loading' && job.cancel) {
        jobs.delete(src);
        job.cancel();
        return true;
      }
      if (job.state === 'ready') evict(job);
      else {
        dequeue(job);
        job.reject(cancelled());
        jobs.delete(src);
      }
      job.state = 'released';
      return true;
    }
    function dispose() {
      queues.clear();
      for (const job of jobs.values()) {
        if (job.state === 'queued') job.reject(new Error('Loader disposed'));
        job.state = 'disposed';
      }
      for (const job of jobs.values()) if (job.cancel) job.cancel();
      jobs.clear();
      ready.clear(); pixels = 0;
    }
    return { load, prune, release, hasPending: () => running > 0 || queues.size > 0,
      pause: () => { paused = true; }, resume: () => { paused = false; pump(); }, dispose,
      stats: () => ({ entries: jobs.size, running, cancelled: cancelledCount,
        queued: jobs.size - running - ready.size,
        pixels }) };
  }
  const orderedVariants = new WeakMap();
  let avifSupport;
  function supportsAvif() {
    if (!avifSupport) {
      avifSupport = new Promise(function (resolve) {
        if (typeof document === 'undefined') { resolve(false); return; }
        const probe = document.createElement('img');
        probe.onload = function () { resolve(true); };
        probe.onerror = function () { resolve(false); };
        probe.src = 'data:image/avif;base64,AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAIAAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAAAQAAAAEAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBIAAAAAAAE2NvbHJuY2x4AAEADQAGgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAAKG1kYXQSAAoHOAAGkBDQaTITE8JjJoDDDD8AgACQSFELK2qtGA==';
      });
    }
    return avifSupport;
  }
  function source(item, side, detail, avif) {
    const variants = detail ? item.details : item.thumbnails;
    if (Array.isArray(variants) && variants.length) {
      let sorted = orderedVariants.get(variants);
      if (!sorted) { sorted = variants.slice().sort((a, b) => a.side - b.side); orderedVariants.set(variants, sorted); }
      const variant = sorted.find(v => v.side >= side) || sorted[sorted.length - 1];
      return (avif && variant.avif) || variant.file;
    }
    return detail ? item.file : (item.thumb || item.file);
  }
  const api = { create, source, supportsAvif };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GalleryImages = api;
})(typeof window === 'undefined' ? globalThis : window);
