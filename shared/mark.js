/**
 * imnothere — pixel "hidden eye" mark (icon option E), drawn as crisp SVG.
 * '#' = eye pixels (currentColor), '/' = the slash (accent colour).
 * When paused, the slash dims so the eye reads as "visible again".
 */
(function (root) {
  "use strict";

  const GRID = [
    "                ",
    "                ",
    "             /  ",
    "            //  ",
    "     ###### /   ",
    "   ###    /#/   ",
    "  ##   ## /# #  ",
    "  #   # #/#  #  ",
    "  #  #/# #   #  ",
    "  # #/ ##   ##  ",
    "   /#/    ###   ",
    "   / ######     ",
    "  //            ",
    "  /             ",
    "                ",
    "                "
  ];

  function svgNode(tag, attributes) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  }

  root.__imnothereMark = function (size) {
    const svg = svgNode("svg", {
      viewBox: "0 1 16 14", width: size, height: Math.round(size * 14 / 16),
      "shape-rendering": "crispEdges", "aria-hidden": true
    });
    GRID.forEach((line, y) => {
      for (let x = 0; x < line.length; x++) {
        if (line[x] === " ") continue;
        const rect = svgNode("rect", {
          x, y, width: 1, height: 1,
          fill: line[x] === "/" ? "var(--inh-accent, #f4b95a)" : "currentColor"
        });
        if (line[x] === "/") rect.classList.add("inh-slash");
        svg.appendChild(rect);
      }
    });
    return svg;
  };

  root.__imnothereActionIcon = function (kind, size = 14) {
    const svg = svgNode("svg", {
      viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor",
      "stroke-width": 2.2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": true
    });
    if (kind === "zoom") {
      svg.append(svgNode("circle", { cx: 11, cy: 11, r: 7 }),
        svgNode("path", { d: "M21 21l-4.35-4.35 M11 8v6 M8 11h6" }));
    } else {
      svg.append(svgNode("path", { d: "M12 3v12 M7 10l5 5 5-5 M5 20h14" }));
    }
    return svg;
  };
})(globalThis);
