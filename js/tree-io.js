/**
 * tree-io.js — Combined tree I/O helpers for Newick/NEXUS and map-oriented annotation analysis.
 */

import { extractNewick, parseNewickTree, walkTree, valuePreview } from './tree-graph.js';
export { parseDelimited } from './annotation-utils.js';

const _ANNOTATION_PUNCT = new Set([',', '}', ']', '{', '=', ':', '[&']);

function _parseAnnotationValueToken(tokens, startIdx) {
  const tok = tokens[startIdx];
  if (tok == null) throw new Error('Unexpected end of annotation block');
  if (tok === '{') {
    const arr = [];
    let idx = startIdx + 1;
    while (idx < tokens.length) {
      const cur = tokens[idx];
      if (cur === ',') { idx++; continue; }
      if (cur === '}') return { value: arr, nextIdx: idx + 1 };
      const parsed = _parseAnnotationValueToken(tokens, idx);
      arr.push(parsed.value);
      idx = parsed.nextIdx;
    }
    throw new Error('Unbalanced braces in annotation value');
  }
  if (tok === '}' || tok === ',') {
    throw new Error(`Unexpected token ${tok} in annotation value`);
  }
  let t = tok;
  if (t.startsWith('"') || t.startsWith("'")) t = t.slice(1);
  if (t.endsWith('"')   || t.endsWith("'"))   t = t.slice(0, -1);
  // The tokenizer splits on ':' (the Newick branch-length separator), which
  // breaks an unquoted value such as GP:A82V apart.  Inside an annotation a
  // ':' can only be part of the value, so rejoin it.
  let nextIdx = startIdx + 1;
  if (t === tok) {
    while (tokens[nextIdx] === ':' && tokens[nextIdx + 1] != null &&
           !_ANNOTATION_PUNCT.has(tokens[nextIdx + 1])) {
      t += ':' + tokens[nextIdx + 1];
      nextIdx += 2;
    }
  }
  if (t === '?' || t === '') return { value: null, nextIdx };
  const num = Number(t);
  return { value: !isNaN(num) ? num : t, nextIdx };
}

export function parseNewick(newickString, tipNameMap = null) {
  // Strip an optional leading [&R] / [&r] rooted-tree flag (NEXUS convention)
  // that precedes the opening '(' of the Newick string.
  let _rootedByFlag = false;
  const _rMatch = newickString.match(/^\s*\[&[Rr]\]\s*/);
  if (_rMatch) {
    newickString = newickString.slice(_rMatch[0].length);
    _rootedByFlag = true;
  }
  const tokens = newickString.split(/\s*('[^']*'|"[^"]*"|;|\(|\)|,|:|=|\[&|\]|\{|\})\s*/).filter(t => t.length > 0);
  let level = 0;
  let currentNode = null;
  let nodeStack = [];
  let labelNext = false;
  let lengthNext = false;
  let inAnnotation = false;
  let annotationKeyNext = true;
  let annotationKey = null;

  let idCounter = 0;
  function newId() { return `n${idCounter++}`; }

  for (let idx = 0; idx < tokens.length; idx++) {
    const token = tokens[idx];
    if (inAnnotation) {
      if (token === "=") {
        annotationKeyNext = false;
      } else if (token === ",") {
        annotationKeyNext = true;
      } else if (token === "]") {
        inAnnotation = false;
        annotationKeyNext = true;
      } else if (annotationKeyNext) {
        annotationKey = token.replace(/^['"]|['"]$/g, '');
      } else {
        const parsed = _parseAnnotationValueToken(tokens, idx);
        currentNode.annotations[annotationKey] = parsed.value;
        idx = parsed.nextIdx - 1;
        annotationKeyNext = true;
      }
      continue;
    }

    if (token === "(") {
      const node = { id: newId(), level, parent: currentNode, children: [], annotations: {} };
      level++;
      if (currentNode) nodeStack.push(currentNode);
      currentNode = node;
    } else if (token === ",") {
      labelNext = false;
      const parent = nodeStack.pop();
      parent.children.push(currentNode);
      currentNode = parent;
    } else if (token === ")") {
      labelNext = false;
      const parent = nodeStack.pop();
      parent.children.push(currentNode);
      level--;
      currentNode = parent;
      labelNext = true;
    } else if (token === ":") {
      labelNext = false;
      lengthNext = true;
    } else if (token === ";") {
      if (level > 0) throw new Error("Unbalanced brackets in Newick string");
      break;
    } else if (token === "[&") {
      inAnnotation = true;
    } else {
      if (lengthNext) {
        currentNode.length = parseFloat(token);
        lengthNext = false;
      } else if (labelNext) {
        currentNode.label = token;
        if (currentNode.parent == null) currentNode._isRooted = true;
        if (!token.startsWith("#")) {
          // Store raw value under a temporary key; the caller will rename it
          // once the user has chosen an annotation name.
          currentNode.annotations["_node_label"] = token;
        } else {
          currentNode.id = token.slice(1);
        }
        labelNext = false;
      } else {
        // external node
        if (!currentNode.children) currentNode.children = [];
        let name = tipNameMap ? (tipNameMap.get(token) || token) : token;
        name = name.replace(/^['"]|['"]$/g, '').trim().replace(/'/g, '');
        const externalNode = {
          id: newId(),
          name,
          parent: currentNode,
          annotations: {}
        };
        if (currentNode) nodeStack.push(currentNode);
        currentNode = externalNode;
      }
    }
  }

  if (level > 0) throw new Error("Unbalanced brackets in Newick string");

  // ── Post-process: parse pipe-delimited tip names for date annotations ────
  const DATE_RE   = /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/;
  const CURRENT_YEAR = new Date().getFullYear();
  function annotateDates(root) {
    // Iterative DFS to avoid stack overflow on large/deep trees.
    const stack = [root];
    while (stack.length) {
      const node = stack.pop();
      const isTip = !node.children || node.children.length === 0;
      if (isTip && node.name && node.name.includes('|')) {
        const parts = node.name.split('|');
        const last  = parts[parts.length - 1].trim();
        if (!("date" in node.annotations)) {
          if (DATE_RE.test(last)) {
            node.annotations['date'] = last;
          } else {
            const asInt = Number(last);
            if (Number.isInteger(asInt) && asInt > 0 && asInt <= CURRENT_YEAR) {
              node.annotations['date'] = String(asInt);
            }
          }
        }
      }
      if (node.children) {
        for (let j = node.children.length - 1; j >= 0; j--) stack.push(node.children[j]);
      }
    }
  }
  if (currentNode) annotateDates(currentNode);

  // Propagate the [&R] flag so fromNestedRoot can mark the graph as rooted.
  if (_rootedByFlag && currentNode) currentNode._isRooted = true;

  return currentNode;
}

/**
 * Parse a NEXUS taxon label that may carry a [&key=value,...] annotation block.
 * Returns { name, annotations }.
 * Input examples:
 *   'KX228391|homo_sapiens|brazil|2016-03-03'[&lineage="D",clade="II-ECSA"]
 *   Taxon_A
 */
function _parseTaxonLabel(raw) {
  const annotStart = raw.indexOf('[&');
  let name = annotStart === -1 ? raw : raw.slice(0, annotStart);
  // Strip surrounding quotes from tip name.
  name = name.trim().replace(/^['"]|['"]$/g, '');

  const annotations = {};
  if (annotStart !== -1) {
    const annotEnd = raw.indexOf(']', annotStart);
    const inner = annotEnd === -1 ? raw.slice(annotStart + 2) : raw.slice(annotStart + 2, annotEnd);
    // Reuse the same token-split approach as parseNewick for consistency.
    const tokens = inner.split(/\s*(',?"[^"]*"|'[^']*'|[=,{}])\s*/);
    let keyNext = true;
    let key = null;
    const filteredTokens = tokens.map(t => t.trim()).filter(Boolean);
    for (let idx = 0; idx < filteredTokens.length; idx++) {
      const t = filteredTokens[idx];
      if (t === '=')  { keyNext = false; continue; }
      if (t === ',')  { keyNext = true; continue; }
      if (keyNext) {
        key = t.replace(/^['"]|['"]$/g, ''); // preserve key name including any '.' (e.g. 97.5%_HPD)
      } else {
        const parsed = _parseAnnotationValueToken(filteredTokens, idx);
        annotations[key] = parsed.value;
        idx = parsed.nextIdx - 1;
        keyNext = true;
      }
    }
  }
  return { name, annotations };
}

/**
 * Parse a NEXUS string, return array of root-node objects.
 */
export function parseNexus(nexus, { appName = 'settings' } = {}) {
  const trees = [];
  const rawText = nexus;
  // Escape appName for use in a RegExp (handles hyphens, dots, etc.)
  const _appNameRe = appName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Robust block extraction using a simple state machine
  const lines = rawText.split('\n');
  let inTreesBlock = false;
  let inTaxaBlock  = false;
  let inTaxLabels  = false;
  const tipNameMap  = new Map();
  // Map from (unquoted) taxon name → annotation object collected from taxa block
  const taxonAnnotMap = new Map();
  let inTranslate = false;
  let appSettings    = null;
  let inAppBlock     = false;
  let appBuffer      = '';

  for (const rawLine of lines) {
    const line  = rawLine.trim();
    const lower = line.toLowerCase();

    // ── Taxa block ────────────────────────────────────────────────────────
    if (!inTreesBlock && (lower === 'begin taxa;' || lower.startsWith('begin taxa;'))) {
      inTaxaBlock = true; continue;
    }
    if (inTaxaBlock) {
      if (lower === 'end;' || lower === 'end') { inTaxaBlock = false; inTaxLabels = false; continue; }
      if (lower === 'taxlabels' || lower === 'taxlabels;') { inTaxLabels = true; continue; }
      if (lower.startsWith('dimensions')) continue; // ntax= line — skip
      if (inTaxLabels) {
        if (line === ';') { inTaxLabels = false; continue; }
        // A taxlabels line may end with ; (last entry) — strip it.
        const entry = line.replace(/;$/, '').trim();
        if (entry) {
          const { name, annotations } = _parseTaxonLabel(entry);
          if (name && Object.keys(annotations).length > 0) {
            taxonAnnotMap.set(name, annotations);
          }
        }
      }
      continue;
    }

    // ── Trees block ───────────────────────────────────────────────────────
    if (lower === 'begin trees;' || lower.startsWith('begin trees;')) {
      inTreesBlock = true; inTranslate = false; continue;
    }
    if (inTreesBlock) {
      if (lower === 'end;' || lower === 'end') { inTreesBlock = false; continue; }

      // Detect embedded app settings comment: [appname={...}] (single or multi-line)
      if (inAppBlock) {
        if (line.endsWith('}]')) {
          appBuffer += '\n' + line.slice(0, -1); // strip trailing ]
          inAppBlock = false;
          try { appSettings = JSON.parse(appBuffer); } catch { /* ignore malformed */ }
          appBuffer = '';
        } else {
          appBuffer += '\n' + line;
        }
        continue;
      }
      if (new RegExp('^\\[' + _appNameRe + '=\\{', 'i').test(line)) {
        const singleLine = line.match(new RegExp('^\\[' + _appNameRe + '=([\\s\\S]*?)\\]$', 'i'));
        if (singleLine) {
          try { appSettings = JSON.parse(singleLine[1]); } catch { /* ignore malformed */ }
        } else {
          inAppBlock = true;
          appBuffer  = line.replace(new RegExp('^\\[' + _appNameRe + '=', 'i'), ''); // keep the opening {
        }
        continue;
      }

      if (lower === 'translate') { inTranslate = true; continue; }
      if (inTranslate) {
        if (line === ';') { inTranslate = false; continue; }
        // lines like: 1 TaxonName,
        const clean = line.replace(/,$/, '').replace(/;$/, '');
        const parts = clean.split(/\s+/);
        if (parts.length >= 2) tipNameMap.set(parts[0], parts.slice(1).join(' '));
        if (line.endsWith(';')) inTranslate = false;
      } else {
        // line like: tree TREE1 = [&R] (...)
        const idx = line.indexOf('(');
        if (idx !== -1) {
          const prefix    = line.slice(0, idx);
          const isRooted  = /\[&[Rr]\]/.test(prefix);
          const newickStr = line.slice(idx);
          const root = parseNewick(
            newickStr,
            tipNameMap.size > 0 ? tipNameMap : null
          );
          if (isRooted && root) root._isRooted = true;
          trees.push({ root, tipNameMap, appSettings, isRooted });
        }
      }
    }
  }

  // If we found app settings but the tree line came before the comment,
  // back-fill any entries that didn't yet have it.
  if (appSettings) {
    for (const t of trees) {
      if (!t.appSettings) t.appSettings = appSettings;
    }
  }

  // ── Apply taxa-block annotations to tips ─────────────────────────────────
  if (taxonAnnotMap.size > 0) {
    for (const treeEntry of trees) {
      const mismatched = [];
      const stack = [treeEntry.root];
      while (stack.length) {
        const node = stack.pop();
        const isTip = !node.children || node.children.length === 0;
        if (isTip && node.name) {
          const annots = taxonAnnotMap.get(node.name);
          if (annots) {
            // Merge: taxa-block annotations do NOT overwrite existing in-tree annotations.
            for (const [k, v] of Object.entries(annots)) {
              if (!(k in node.annotations)) node.annotations[k] = v;
            }
          } else {
            mismatched.push(node.name);
          }
        }
        if (node.children) for (const c of node.children) stack.push(c);
      }
      if (mismatched.length > 0) {
        const MAX = 5;
        const sample = mismatched.slice(0, MAX).map(n => `"${n}"`).join(', ');
        const more   = mismatched.length > MAX ? ` … and ${mismatched.length - MAX} more` : '';
        console.warn(
          `[PearTree] ${mismatched.length} tip(s) in the tree have no matching entry in the taxa block: ${sample}${more}`
        );
        treeEntry.taxonAnnotWarnings = mismatched;
      }
    }
  }

  return trees;
}

// ── Newick / NEXUS serialiser ─────────────────────────────────────────────────

/** Escape a Newick/NEXUS taxon name with single quotes when needed. */
function newickEsc(name) {
  if (!name) return '';
  if (/[(),;:\[\]\s]/.test(name)) return `'${name.replace(/'/g, "''")}'`;
  return name;
}

/** Format a branch length compactly (no scientific notation for typical values). */
function fmtLen(n) {
  if (n == null || isNaN(n)) return null;
  if (n === 0) return '0';
  return parseFloat(n.toPrecision(12)).toString();
}

/** Build a BEAST/FigTree-style [&key=val,...] annotation block. */
function fmtAnnot(annotations, annotKeys) {
  if (!annotations || annotKeys.length === 0) return '';
  const parts = [];
  for (const key of annotKeys) {
    const val = annotations[key];
    if (val === undefined || val === null) continue;
    if (Array.isArray(val)) {
      const elems = val.map(v => typeof v === 'string' ? `"${v.replace(/\\/g,'\\\\').replace(/"/g,'\\"')}"` : v);
      parts.push(`${key}={${elems.join(',')}}`);
    } else if (typeof val === 'string') {
      parts.push(`${key}="${val.replace(/\\/g,'\\\\').replace(/"/g,'\\"')}"`);
    } else {
      parts.push(`${key}=${val}`);
    }
  }
  return parts.length > 0 ? `[&${parts.join(',')}]` : '';
}

/**
 * Return the branch length from child index `ci` toward parent direction `pi`.
 * Handles the special case where root-adjacent nodes store total edge length.
 */
function branchLen(ci, pi, g) {
  if (pi < 0) return null;
  const { nodeA, nodeB, lenA, lenB } = g.root;
  if (ci === nodeA && pi === nodeB) return lenA;
  if (ci === nodeB && pi === nodeA) return lenB;
  return g.nodes[ci].lengths[0];
}

/**
 * Recursively serialize the subtree rooted at `nodeIdx` (coming from direction
 * `parentIdx`, which is excluded from children) into a Newick string fragment.
 */
function newickNode(nodeIdx, parentIdx, g, annotKeys, nodeLabelKey, tipNameFn = null) {
  const node      = g.nodes[nodeIdx];
  const annotStr  = fmtAnnot(node.annotations, annotKeys);
  const childIdxs = node.adjacents.filter(i => i !== parentIdx);
  if (childIdxs.length === 0) {
    const safeName = newickEsc((tipNameFn ? tipNameFn(node) : (node.name || node.label || '')) || '');
    return `${safeName}${annotStr}`;
  }
  const parts = childIdxs.map(ci => {
    const cStr   = newickNode(ci, nodeIdx, g, annotKeys, nodeLabelKey, tipNameFn);
    const len    = branchLen(ci, nodeIdx, g);
    const lenStr = len != null ? `:${fmtLen(len)}` : '';
    return `${cStr}${lenStr}`;
  });
  let nodeLabel = node.name ? newickEsc(node.name) : '';
  if (nodeLabelKey) {
    const val = node.annotations?.[nodeLabelKey];
    if (val != null && val !== '') nodeLabel = String(parseFloat(Number(val).toPrecision(6)));
  }
  return `(${parts.join(',')})${nodeLabel}${annotStr}`;
}

/**
 * Serialize the PhyloGraph `g` (or a subtree rooted at `subtreeRootId`) to
 * a Newick string ended with ';'.
 */
export function graphToNewick(g, subtreeRootId, annotKeys, nodeLabelKey = null, tipNameFn = null) {
  const { nodeA, nodeB, lenA } = g.root;
  let body;
  if (subtreeRootId) {
    const idx = g.origIdToIdx.get(subtreeRootId);
    if (idx === undefined) return null;
    const node = g.nodes[idx];
    const parentIdx = node.adjacents.length > 0 ? node.adjacents[0] : -1;
    body = newickNode(idx, parentIdx, g, annotKeys, nodeLabelKey, tipNameFn);
  } else if (lenA === 0) {
    // nodeA is the actual root (trifurcating or annotated)
    body = newickNode(nodeA, -1, g, annotKeys, nodeLabelKey, tipNameFn);
  } else {
    // Virtual root between nodeA and nodeB
    const aStr = newickNode(nodeA, nodeB, g, annotKeys, nodeLabelKey, tipNameFn);
    const bStr = newickNode(nodeB, nodeA, g, annotKeys, nodeLabelKey, tipNameFn);
    const aLen = lenA != null        ? `:${fmtLen(lenA)}`        : '';
    const bLen = g.root.lenB != null ? `:${fmtLen(g.root.lenB)}` : '';
    body = `(${aStr}${aLen},${bStr}${bLen})`;
  }
  return body + ';';
}
/**
 * Wrap a Newick string in a NEXUS envelope.
 *
 * @param {string}  newick          - Newick string (from graphToNewick)
 * @param {object}  [opts]
 * @param {boolean} [opts.rooted]   - Emit the [&R] rooted flag (default false)
 * @param {string}  [opts.appName]  - Key for the embedded settings comment
 * @param {object}  [opts.settings] - Settings object to embed; omitted if falsy or appName absent
 * @returns {string} Complete NEXUS text
 */
export function buildNexus(newick, { rooted = false, appName = null, settings = null } = {}) {
  const rootedTag    = rooted ? '[&R] ' : '';
  const settingsLine = (appName && settings)
    ? `\t[${appName}=${JSON.stringify(settings, null, 2)}]\n`
    : '';
  return `#NEXUS\nBEGIN TREES;\n\ttree TREE1 = ${rootedTag}${newick}\n${settingsLine}END;\n`;
}
// -----------------------------------------------------------------------------
// Additional map-oriented analysis helpers retained from main branch
// -----------------------------------------------------------------------------

export function analyzeTreeAnnotations(text) {
  const newick = extractNewick(text);
  const root = parseNewickTree(newick);
  const samplesByKey = {};
  const keyOrder = [];

  walkTree(root, node => {
    for (const [k, v] of Object.entries(node.annotations || {})) {
      if (!samplesByKey[k]) {
        samplesByKey[k] = [];
        keyOrder.push(k);
      }
      if (samplesByKey[k].length < 3) samplesByKey[k].push(valuePreview(v));
    }
  });

  const annotationKeys = keyOrder;
  const suggested = {
    longitudeKey: bestKey(annotationKeys, [/\blon\b/i, /\blng\b/i, /long/i, /longitude/i, /coord.?x/i]),
    latitudeKey: bestKey(annotationKeys, [/\blat\b/i, /latitude/i, /coord.?y/i]),
    hpdKey: bestKey(annotationKeys, [/95.?%.*hpd/i, /hpd/i, /polygon/i, /shape/i, /region/i]),
    locationKey: bestKey(annotationKeys, [/location/i, /state/i, /trait/i, /deme/i, /region/i]),
    posteriorKey: bestKey(annotationKeys, [/posterior/i, /prob/i, /density/i, /vector/i, /set.*prob/i]),
  };

  return {
    hasBeastAnnotations: annotationKeys.length > 0,
    annotationKeys,
    samplesByKey,
    suggested,
    likelyContinuous: !!(suggested.longitudeKey && suggested.latitudeKey),
    likelyDiscrete: !!(suggested.locationKey || suggested.posteriorKey),
  };
}

/**
 * Parse Newick/Nexus text into renderable tree layer data using user field mappings.
 */
export function parseTreeData(text, mapping = {}) {
  const newick = extractNewick(text);
  const root = parseNewickTree(newick);

  const nodes = [];
  const branches = [];
  const hpdRegions = [];
  let nodeSeq = 0;

  function visit(node) {
    nodeSeq += 1;
    const nodeId = `n${nodeSeq}`;

    const lon = coerceNumber(node.annotations?.[mapping.longitudeKey]);
    const lat = coerceNumber(node.annotations?.[mapping.latitudeKey]);
    const hasCoord = Number.isFinite(lon) && Number.isFinite(lat);

    if (hasCoord) {
      nodes.push({
        id: nodeId,
        longitude: lon,
        latitude: lat,
        label: node.name || '',
        location: mapping.locationKey ? node.annotations?.[mapping.locationKey] ?? null : null,
        posterior: mapping.posteriorKey ? node.annotations?.[mapping.posteriorKey] ?? null : null,
      });
    }

    if (mapping.hpdKey) {
      const hpdValue = node.annotations?.[mapping.hpdKey];
      const polygon = extractPolygon(hpdValue);
      if (polygon) {
        hpdRegions.push({ nodeId, coordinates: polygon, sourceKey: mapping.hpdKey });
      }
    }

    for (const child of node.children || []) {
      const childInfo = visit(child);
      if (hasCoord && childInfo.hasCoord) {
        branches.push({
          startLon: lon,
          startLat: lat,
          endLon: childInfo.lon,
          endLat: childInfo.lat,
          sourceNode: nodeId,
          targetNode: childInfo.nodeId,
        });
      }
    }

    return { nodeId, lon, lat, hasCoord };
  }

  visit(root);

  return {
    nodes,
    branches,
    hpdRegions,
    metadata: {
      mapping,
      nodeCount: nodes.length,
      branchCount: branches.length,
      hasDiscreteStates: !!mapping.locationKey,
      hasPosteriorDensity: !!mapping.posteriorKey,
      hasHPD: !!mapping.hpdKey,
    },
  };
}

function bestKey(keys, patterns) {
  for (const p of patterns) {
    const hit = keys.find(k => p.test(k));
    if (hit) return hit;
  }
  return '';
}

function coerceNumber(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  if (Array.isArray(v) && v.length === 1) return coerceNumber(v[0]);
  return null;
}

function extractPolygon(v) {
  const pairs = [];

  function walk(x) {
    if (Array.isArray(x)) {
      if (x.length === 2) {
        const a = coerceNumber(x[0]);
        const b = coerceNumber(x[1]);
        if (Number.isFinite(a) && Number.isFinite(b)) {
          pairs.push([a, b]);
          return;
        }
      }
      for (const y of x) walk(y);
    }
  }

  walk(v);
  return pairs.length >= 3 ? pairs : null;
}
