// Playwright mutes Chrome; Firefox and WebKit would play the wind out loud on whoever runs the checks.
// An init script: whatever goes to the speakers passes a gain of nothing first. The context runs as it would.
export const QUIET = `{ const to = AudioNode.prototype.connect; AudioNode.prototype.connect = function (d, ...a) {
  if (!(d instanceof AudioDestinationNode)) return to.call(this, d, ...a);
  const g = this.context.createGain(); g.gain.value = 0; to.call(this, g); to.call(g, d); window.hushed = (window.hushed ?? 0) + 1; return d;
}; }`;
