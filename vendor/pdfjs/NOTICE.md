# Third-party notices for the offline PDF reader

This directory contains a modified, text-only build of Mozilla PDF.js from the npm package pdfjs-dist 5.6.205 (build ada343803). Copyright 2024 Mozilla Foundation. The PDF.js JavaScript is licensed under the Apache License, Version 2.0. See LICENSE and https://github.com/mozilla/pdf.js .

The compressed CMap tables for simplified and traditional Chinese come from the same distribution. Copyright 1990-2009 Adobe Systems Incorporated. See CMAPS-LICENSE for the separate terms, disclaimer and required notices.

The file bundle.mjs documents and reproduces the modifications. It compiles the standard browser and worker modules into a locally scoped, minified text-extraction engine. Rendering is unsupported. The modifications remove the global PDF.js exports, replace dynamic resource loading with the bundled core, isolate runtime compatibility helpers and block external fetching. The CMap data is bundled in base64. The host supplies document bytes directly and handles worker isolation. No network resource or user data is included in this distribution.

To rebuild, use Node.js 24 with esbuild 0.28.2 available to Node, then run node vendor/pdfjs/bundle.mjs with the local pdfjs-dist 5.6.205 package directory as its argument. The normal plugin build uses the prebuilt files and does not require pdfjs-dist.
