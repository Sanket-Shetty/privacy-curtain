// Privacy Curtain: notices when this page starts or stops sharing the screen.
// Runs in the page's own world, because that is the only place the page's screen-share
// request can be seen. It tells content.js with a DOM event and does nothing else:
// it never reads, changes or blocks the share.

(() => {
  'use strict';

  if (window.__privacyCurtainShareWatch) return;
  if (typeof MediaDevices !== 'function' || typeof MediaDevices.prototype.getDisplayMedia !== 'function') return;
  window.__privacyCurtainShareWatch = true;

  const original = MediaDevices.prototype.getDisplayMedia;
  const tracks = new Set();
  let poll = 0;

  const tell = () => document.dispatchEvent(new CustomEvent('privacy-curtain:share', { detail: tracks.size }));

  function check() {
    for (const track of tracks) if (track.readyState === 'ended') tracks.delete(track);
    if (!tracks.size && poll) {
      clearInterval(poll);
      poll = 0;
    }
    tell();
  }

  function follow(track) {
    if (!track || track.readyState === 'ended' || tracks.has(track)) return;
    tracks.add(track);
    track.addEventListener('ended', check);
    // Stopping a track from code fires no event, and a clone keeps the share alive.
    const stop = track.stop;
    track.stop = function stopTrack(...args) {
      const result = stop.apply(this, args);
      check();
      return result;
    };
    const clone = track.clone;
    track.clone = function cloneTrack(...args) {
      const copy = clone.apply(this, args);
      follow(copy);
      tell();
      return copy;
    };
    if (!poll) poll = setInterval(check, 2000);
  }

  function getDisplayMedia(...args) {
    const request = original.apply(this, args);
    request.then(
      (stream) => {
        try {
          for (const track of stream.getTracks()) follow(track);
          tell();
        } catch {
          // Never let the watcher break a share.
        }
      },
      () => {},
    );
    return request;
  }

  try {
    Object.defineProperty(MediaDevices.prototype, 'getDisplayMedia', {
      value: getDisplayMedia,
      writable: true,
      configurable: true,
      enumerable: true,
    });
  } catch {
    return;
  }

  // content.js asks for the current answer when it starts (or restarts after an update).
  document.addEventListener('privacy-curtain:ask', tell);
})();
