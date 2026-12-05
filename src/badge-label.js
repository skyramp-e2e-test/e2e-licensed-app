'use strict';

/** Returns "Badge: <label>" for a non-empty label; throws on an empty one. */
function badgeLabel(label) {
  if (typeof label !== 'string' || label.trim() === '') throw new TypeError('badgeLabel: label must be a non-empty string');
  return `Badge: ${label.trim()}`;
}

module.exports = { badgeLabel };
