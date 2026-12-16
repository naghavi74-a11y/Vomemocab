// v19 pixel skin: the small line drawings (Art spots: sun, sea, sound waves…)
// are redrawn as pixel art. Each SVG spot is painted onto a tiny canvas
// (26 px wide), its edges made hard, and the canvas is shown at the spot's size
// with crisp pixels.
(function () {
  const GRID = 26;
  function pixelSpot(svg) {
    if (svg.dataset.px) return;
    svg.dataset.px = "1";
    const w = svg.width.baseVal.value || 64, h = svg.height.baseVal.value || 64;
    const gh = Math.max(1, Math.round((GRID * h) / w));
    const clone = svg.cloneNode(true);
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", GRID);
    clone.setAttribute("height", gh);
    const colour = getComputedStyle(svg).color;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = GRID; c.height = gh;
      const x = c.getContext("2d");
      x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height);
      for (let i = 3; i < d.data.length; i += 4) d.data[i] = d.data[i] > 70 ? 255 : 0;
      x.putImageData(d, 0, 0);
      c.className = "spot-px";
      c.style.width = w + "px";
      c.style.height = h + "px";
      c.setAttribute("aria-hidden", "true");
      if (svg.isConnected) svg.replaceWith(c);
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(clone.outerHTML.replace(/currentColor/g, colour));
  }
  const scan = (root) => root.querySelectorAll && root.querySelectorAll("svg.spot").forEach(pixelSpot);
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => n.nodeType === 1 && (n.matches && n.matches("svg.spot") ? pixelSpot(n) : scan(n))))).observe(document.body, { childList: true, subtree: true });
  scan(document.body);
})();
