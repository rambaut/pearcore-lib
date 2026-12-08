// annotation-utils.js — Generic annotation type inference, schema building & formatting.
// Extracted from phylograph.js so apps that are not tree-specific can share
// annotation infrastructure (curator, importer, legends, etc.).
// ─────────────────────────────────────────────────────────────────────────────

// ── Well-known annotation bounds ──────────────────────────────────────────

/**
 * Well-known annotation names whose colour/legend scales should span a fixed
 * range (e.g. 0–1 for posterior probability) regardless of the data range.
 *
 * Keys are matched case-insensitively.  A `null` bound means "use observed".
 * @type {Map<string, {min:number, max:number}>}
 */
export const KNOWN_ANNOTATION_BOUNDS = new Map([
  // Bayesian posterior probability / support
  ['posterior',             { min: 0, max: 1 }],
  ['posterior_probability', { min: 0, max: 1 }],
  ['prob',                  { min: 0, max: 1 }],
  ['probability',           { min: 0, max: 1 }],
  // Bootstrap / general node support expressed as a proportion (0–1)
  // or percentage (0–100) – detected at schema-build time from observed values.
  ['support',               { min: 0, max: 1 }],
  ['bootstrap',             { min: 0, max: 1 }],
  // Explicitly percent-named annotations
  ['percent',               { min: 0, max: 100 }],
  ['percentage',            { min: 0, max: 100 }],
  ['pct',                   { min: 0, max: 100 }],
  ['perc',                  { min: 0, max: 100 }],
  // Common date/time decimal-year annotations do NOT have fixed bounds — omitted.
]);

/**
 * Annotation names that are inherently *branch* annotations: stored on the
 * descendant node in a rooted tree but semantically describe the branch
 * leading to the parent, not a property of the node itself.  These are
 * transferred to the new descendant when a tree is rerooted.
 *
 * Matched case-insensitively.
 * @type {Set<string>}
 */
export const KNOWN_BRANCH_ANNOTATIONS = new Set([
  'bootstrap', 'support',
  'posterior', 'posterior_probability', 'prob', 'probability',
  'label',    // raw non-numeric Newick internal-node labels
]);

// ── Type helpers ──────────────────────────────────────────────────────────

/**
 * True for any numeric annotation type: real, integer, proportion, or percentage.
 * Use instead of multiple `=== 'real' || === 'integer'` comparisons.
 * @param {string} dt
 */
export function isNumericType(dt) {
  return dt === 'real' || dt === 'integer' || dt === 'proportion' || dt === 'percentage';
}

/** Return the effective annotation type used for palette and legend selection. */
export function getEffectiveAnnotationType(def) {
  if (def?.dataType === 'list') return def.elementType?.dataType ?? 'list';
  return def?.dataType ?? 'unknown';
}

/** True when an annotation should use categorical/ordinal palette behaviour. */
export function isDiscreteAnnotationType(def) {
  const dt = getEffectiveAnnotationType(def);
  return dt === 'categorical' || dt === 'ordinal' || dt === 'mutation';
}

/** True when an annotation or list element should use continuous palette behaviour. */
export function isContinuousAnnotationType(def) {
  const dt = getEffectiveAnnotationType(def);
  return isNumericType(dt) || dt === 'date';
}

/**
 * Return true only when a value is a single numeric token, not a mixed string.
 * This intentionally rejects strings like '123/456' or '12,345', even though
 * they contain numeric-looking substrings.
 *
 * @param {any} value
 * @returns {boolean}
 */
export function isNumericAnnotationToken(value) {
  if (value == null) return false;
  const text = String(value).trim();
  if (text === '' || text === '?') return false;
  if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(text)) return false;
  const num = Number(text);
  return Number.isFinite(num);
}

/**
 * Coerce a list of raw values to numbers only when every non-missing value is a
 * full numeric token. Missing values (null, '', '?') are ignored so partially
 * populated annotations can still be treated as numeric if the remaining values
 * are all valid.
 *
 * Returns an array of numbers on success, or null when any non-missing value is
 * not fully coercible (e.g. '123/456').
 *
 * @param {any[]} values
 * @returns {number[]|null}
 */
export function coerceNumericAnnotationValues(values) {
  if (!Array.isArray(values)) return null;
  const coerced = [];
  for (const raw of values) {
    if (raw == null || raw === '' || raw === '?') continue;
    const text = String(raw).trim();
    if (!isNumericAnnotationToken(text)) return null;
    coerced.push(Number(text));
  }
  return coerced;
}

// ── Date utilities ────────────────────────────────────────────────────────

export const DATE_FULL_RE  = /^\d{4}-\d{2}-\d{2}$/;
export const DATE_MONTH_RE = /^\d{4}-\d{2}$/;
export const DATE_YEAR_RE  = /^\d{1,4}$/;

export function isDateString(v) {
  return typeof v === 'string' &&
    (DATE_FULL_RE.test(v) || DATE_MONTH_RE.test(v) || DATE_YEAR_RE.test(v));
}

/**
 * Chronological comparator for ISO date strings (yyyy-mm-dd, yyyy-mm, or yyyy).
 * Compares first by numeric year (so variable-length years like "700" and "1990"
 * sort correctly rather than alphabetically), then by the full string for
 * same-year month/day disambiguation.
 */
export function compareDateStrings(a, b) {
  const aYear = parseInt(a, 10);
  const bYear = parseInt(b, 10);
  if (aYear !== bYear) return aYear - bYear;
  return a < b ? -1 : a > b ? 1 : 0;
}

// ── Mutation utilities ────────────────────────────────────────────────────

/**
 * A mutation: optional `GENE:` prefix, ancestral state, site, descendant state
 * — e.g. `A82V`, `GP:A82V`, `Q57*`, `A82-`.  States are a single letter, `*`
 * (stop) or `-` (gap/deletion); matched case-insensitively.
 */
export const MUTATION_RE = /^(?:([^:\s,;|]+):)?([A-Za-z*-])(\d+)([A-Za-z*-])$/;

/**
 * Parse a mutation string.
 * @param  {any} v
 * @returns {{gene:string, from:string, pos:number, to:string}|null}
 */
export function parseMutation(v) {
  if (typeof v !== 'string') return null;
  const m = MUTATION_RE.exec(v.trim());
  if (!m) return null;
  return { gene: m[1] ?? '', from: m[2], pos: parseInt(m[3], 10), to: m[4] };
}

export function isMutationString(v) {
  return typeof v === 'string' && MUTATION_RE.test(v.trim());
}

function _cmpStr(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

/**
 * Comparator for mutation strings: gene (unprefixed first, then
 * case-insensitive), site as an integer, ancestral state, descendant state.
 * Values that are not mutations sort after those that are, alphabetically.
 */
export function compareMutations(a, b) {
  const ma = parseMutation(a);
  const mb = parseMutation(b);
  if (!ma || !mb) {
    if (ma) return -1;
    if (mb) return 1;
    return _cmpStr(String(a), String(b));
  }
  return _cmpStr(ma.gene.toUpperCase(), mb.gene.toUpperCase())
      || (ma.pos - mb.pos)
      || _cmpStr(ma.from.toUpperCase(), mb.from.toUpperCase())
      || _cmpStr(ma.to.toUpperCase(), mb.to.toUpperCase())
      || _cmpStr(String(a), String(b));
}

/**
 * Reverse the direction of a mutation (`A82V` → `V82A`), keeping any gene
 * prefix.  Arrays are mapped element-wise; anything that is not a mutation is
 * returned unchanged.
 */
export function reverseMutation(v) {
  if (Array.isArray(v)) return v.map(reverseMutation);
  if (typeof v !== 'string') return v;
  const m = MUTATION_RE.exec(v.trim());
  if (!m) return v;
  return `${m[1] != null ? m[1] + ':' : ''}${m[4]}${m[3]}${m[2]}`;
}

/**
 * Split a delimited string of mutations (separated by `,` `;` `|` or
 * whitespace) into its tokens.  Returns null unless there is at least one
 * token and every token is a mutation.
 * @param  {any} v
 * @returns {string[]|null}
 */
export function splitMutationString(v) {
  if (typeof v !== 'string') return null;
  const tokens = v.split(/[\s,;|]+/).filter(t => t.length > 0);
  if (tokens.length === 0 || !tokens.every(isMutationString)) return null;
  return tokens;
}

/**
 * Sort distinct annotation values in the order appropriate to their data type:
 * mutation order for 'mutation', lexicographic otherwise.  Sorts in place and
 * returns the array.
 */
export function sortAnnotationValues(values, dataType) {
  return dataType === 'mutation' ? values.sort(compareMutations) : values.sort();
}

/**
 * Rewrite delimited mutation strings as arrays, in place, for one annotation
 * key.  Applies only when every non-missing value is an array of mutations or
 * a string made up wholly of mutations, and at least one value is an array or
 * holds more than one mutation; single mutations then become one-element
 * arrays so the annotation is uniformly a list.
 * @returns {boolean} true when the key holds (or now holds) mutation lists
 */
function _normaliseMutationLists(items, name) {
  let multi = false;
  let seen  = false;
  const parsed = new Map();
  for (const item of items) {
    if (!Object.prototype.hasOwnProperty.call(item.annotations, name)) continue;
    const v = item.annotations[name];
    if (v === null || v === undefined || v === '?' || v === '') continue;
    if (Array.isArray(v)) {
      if (!v.every(isMutationString)) return false;
      multi = true;
      if (v.length > 0) seen = true;
    } else {
      const tokens = splitMutationString(v);
      if (!tokens) return false;
      if (tokens.length > 1) multi = true;
      seen = true;
      parsed.set(item, tokens);
    }
  }
  if (!multi || !seen) return false;
  for (const [item, tokens] of parsed) item.annotations[name] = tokens;
  return true;
}

/**
 * How many times each mutation of annotation `name` occurs across `items`
 * (one per branch it is on).
 * @returns {Map<string, number>}
 */
export function countMutationValues(items, name) {
  const counts = new Map();
  for (const item of items) {
    const v = item.annotations?.[name];
    if (v === null || v === undefined || v === '?' || v === '') continue;
    for (const e of (Array.isArray(v) ? v : [v])) {
      const k = String(e);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Recompute the distinct-value list of every mutation annotation in a schema
 * from the items' current values.  Used after an operation that rewrites
 * mutations (rerooting reverses them) without rebuilding the whole schema.
 */
export function refreshMutationValues(schema, items) {
  if (!schema) return;
  for (const [name, def] of schema) {
    if (getEffectiveAnnotationType(def) !== 'mutation') continue;
    const seen = new Set();
    for (const item of items) {
      const v = item.annotations?.[name];
      if (v === null || v === undefined || v === '?') continue;
      if (Array.isArray(v)) { for (const e of v) seen.add(String(e)); }
      else seen.add(String(v));
    }
    def.values = [...seen].sort(compareMutations);
    def.valueCounts = countMutationValues(items, name);
    if (def.elementType?.dataType === 'mutation') def.elementType.values = def.values.slice();
  }
}

// ── Annotation formatter ──────────────────────────────────────────────────

/**
 * Build a number-to-string formatter calibrated to an annotation's observed range.
 * Uses the actual data range (observedMin/observedMax) to set resolution, so that
 * consecutive tick labels are always distinguishable, then picks fixed-point or
 * scientific notation based on magnitude.
 *
 * @param  {object} def   AnnotationDef with { dataType, observedMin, observedMax }
 * @param  {string} [mode='ticks']  'ticks' – precision for axis/legend tick labels (~5 divisions);
 *                                  'value' – higher precision for individual data values (+2 dp)
 * @returns {(v:number) => string}
 */
export function makeAnnotationFormatter(def, mode = 'ticks') {
  if (!def || !isNumericType(def.dataType)) {
    return v => String(v);
  }
  // proportion and percentage share the 'real' continuous formatting path;
  // integer (and percentage-from-integers) uses fast integer rounding.
  if (def.dataType === 'integer') return v => String(Math.round(v));
  // If the user has pinned a fixed number of decimal places in the curator, honour it.
  if (def.decimalPlaces != null) return v => v.toFixed(def.decimalPlaces);

  const obsMin   = def.observedMin ?? def.min ?? 0;
  const obsMax   = def.observedMax ?? def.max ?? 1;
  const obsRange = Math.abs(obsMax - obsMin);
  const maxAbs   = Math.max(Math.abs(obsMin), Math.abs(obsMax));

  // Step size assuming ~5 ticks; dpTicks = decimal places to distinguish consecutive ticks.
  const step    = obsRange > 0 ? obsRange / 5 : (maxAbs > 0 ? maxAbs / 5 : 1);
  const dpTicks = step > 0 ? Math.max(0, Math.ceil(-Math.log10(step))) : 2;
  // Value mode adds 2 extra decimal places so individual data points are distinguishable.
  const dp      = mode === 'value' ? dpTicks + 2 : dpTicks;

  // Scientific notation when fixed would need >4 tick-level dp, or magnitude is extreme.
  const useExp = dpTicks > 4 || maxAbs >= 1e6 || (maxAbs > 0 && maxAbs < 1e-3);

  if (useExp) return v => v === 0 ? '0' : v.toExponential(mode === 'value' ? 4 : 2);
  return v => v.toFixed(dp);
}

// ── Type inference ────────────────────────────────────────────────────────

/**
 * Infer an AnnotationDef (without `name`) from a flat array of observed values.
 * Called recursively for list element types.
 *
 * @param  {any[]} values  – all observed non-null values for one annotation key
 * @returns {Omit<AnnotationDef, 'name'>}
 */
export function inferAnnotationType(values) {
  // ── List / interval type: at least one value is an array ────────────────
  if (values.some(v => Array.isArray(v))) {
    const elements = values.flatMap(v => Array.isArray(v) ? v : [v]);
    const elementType = inferAnnotationType(elements);
    // Flag as 'interval' when every value is a 2-element [lower, upper] numeric pair.
    const isInterval = isNumericType(elementType.dataType) &&
      elementType.dataType !== 'list' &&
      values.every(v => Array.isArray(v) && v.length === 2 &&
        typeof v[0] === 'number' && typeof v[1] === 'number' && v[0] <= v[1]);
    return { dataType: isInterval ? 'interval' : 'list', elementType };
  }

  // ── Numeric types ────────────────────────────────────────────────────────
  const coercedNumericValues = coerceNumericAnnotationValues(values);
  if (coercedNumericValues !== null) {
    // Avoid Math.min/max spread — large annotation arrays overflow the argument stack.
    let min = Infinity, max = -Infinity;
    for (const v of coercedNumericValues) { if (v < min) min = v; if (v > max) max = v; }
    const allInteger = coercedNumericValues.every(v => Number.isInteger(v));
    return { dataType: allInteger ? 'integer' : 'real', min, max, observedMin: min, observedMax: max };
  }

  // ── Date type (yyyy-mm-dd, yyyy-mm, or yyyy) ─────────────────────────────
  // Require at least one value in yyyy-mm or yyyy-mm-dd form to confirm it is
  // a date annotation, not just bare integer years (which are detected above).
  const stringValues = values.map(v => String(v));
  if (stringValues.every(isDateString) &&
      stringValues.some(v => DATE_FULL_RE.test(v) || DATE_MONTH_RE.test(v))) {
    const distinct = [...new Set(stringValues)].sort(compareDateStrings);
    return { dataType: 'date', values: distinct, min: distinct[0], max: distinct[distinct.length - 1] };
  }

  // ── Mutation (A82V, GP:A82V) ─────────────────────────────────────────────
  if (values.length > 0 && values.every(isMutationString)) {
    const distinct = [...new Set(values)].sort(compareMutations);
    return { dataType: 'mutation', values: distinct };
  }

  // ── Categorical (default for string / mixed) ─────────────────────────────
  const distinct = [...new Set(stringValues)].sort();
  return { dataType: 'categorical', values: distinct };
}

// ── Schema builder ────────────────────────────────────────────────────────

/**
 * BEAST suffix grouping constants — used by buildAnnotationSchema to detect
 * keys like `height_median` and link them to a base key.
 * HPD annotations (any percentage) are handled separately by a regex pass below.
 */
const BEAST_SUFFIXES = [
  ['_median',  'median'],
  ['_range',   'range'],
  ['_mean',    'mean'],
  ['_lower',   'lower'],
  ['_upper',   'upper'],
];

/**
 * Build an AnnotationSchema by scanning all items (nodes/tips/data rows).
 * The schema is a Map<name, AnnotationDef> keyed by annotation name.
 *
 * Data types are inferred automatically:
 *   real        – all values are non-integer numbers
 *   integer     – all values are integers
 *   date        – all values are ISO date strings (yyyy-mm[-dd]); sorted chronologically
 *   mutation    – all values are mutations (A82V, GP:A82V); distinct values
 *                 listed in gene / site / ancestral / descendant order and the
 *                 annotation is flagged as a branch annotation
 *   categorical – values are strings (or a mix); distinct values listed
 *   ordinal     – not auto-detected; upgrade manually when order is known
 *   list        – values are arrays; elementType is inferred recursively
 *
 * Side effect: an annotation whose values are delimited strings of mutations
 * (e.g. a CSV cell `A82V;T12I`) is rewritten in place on the items as arrays,
 * so it is typed as a list of mutations.  The rewrite is idempotent.
 *
 * @param  {object[]}  items            – array of items with `.annotations` objects
 * @param  {object}    [opts]
 * @param  {Function}  [opts.isTip]     – (item) => boolean; classifies items as
 *                                         tips vs internal items.  When omitted,
 *                                         all items are treated as tips.
 * @param  {Set}       [opts.branchAnnotations]  – names to auto-flag as branch
 *                                                  annotations; defaults to KNOWN_BRANCH_ANNOTATIONS
 * @returns {Map<string, AnnotationDef>}
 */
export function buildAnnotationSchema(items, opts = {}) {
  const isTip = opts.isTip ?? (() => true);
  const branchAnnotations = opts.branchAnnotations ?? KNOWN_BRANCH_ANNOTATIONS;

  // Collect all annotation keys across all items, tracking tip vs internal presence.
  const allKeys = new Set();
  for (const item of items) {
    for (const k of Object.keys(item.annotations)) allKeys.add(k);
  }

  const schema = new Map();
  for (const name of allKeys) {
    _normaliseMutationLists(items, name);
    const values = [];
    let onTips  = false;
    let onNodes = false;
    for (const item of items) {
      if (Object.prototype.hasOwnProperty.call(item.annotations, name)) {
        const v = item.annotations[name];
        if (v !== null && v !== undefined && v !== '?') {
          values.push(v);
          if (isTip(item)) onTips  = true;
          else             onNodes = true;
        }
      }
    }
    if (values.length > 0) {
      const def = { name, onTips, onNodes, ...inferAnnotationType(values) };
      if (def.dataType === 'list' && isDiscreteAnnotationType(def)) {
        const distinct = [...new Set(values.flatMap(v => Array.isArray(v) ? v : [])
          .map(v => String(v)))];
        def.values = sortAnnotationValues(distinct, def.elementType.dataType);
      }
      if (def.dataType === 'list' && isNumericType(def.elementType?.dataType)) {
        def.min = def.elementType.min;
        def.max = def.elementType.max;
        def.observedMin = def.elementType.observedMin;
        def.observedMax = def.elementType.observedMax;
      }

      // Summarize KDE-like curve annotations (array of [x,y] points) so UI tables
      // can show compact metadata instead of raw arrays.
      if (def.dataType === 'list' && /_kde$/i.test(name)) {
        let xMin = Infinity;
        let xMax = -Infinity;
        let countMin = Infinity;
        let countMax = -Infinity;
        let seenAny = false;
        for (const v of values) {
          if (!Array.isArray(v)) continue;
          let n = 0;
          for (const pt of v) {
            if (!Array.isArray(pt) || pt.length < 2) continue;
            const x = +pt[0];
            const y = +pt[1];
            if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
            n += 1;
            if (x < xMin) xMin = x;
            if (x > xMax) xMax = x;
            seenAny = true;
          }
          if (n > 0) {
            if (n < countMin) countMin = n;
            if (n > countMax) countMax = n;
          }
        }
        if (seenAny) {
          def.curveSummary = {
            xMin,
            xMax,
            countMin: Number.isFinite(countMin) ? countMin : 0,
            countMax: Number.isFinite(countMax) ? countMax : 0,
          };
        }
      }

      // Override min/max with well-known fixed bounds when they exist, so the
      // colour scale always spans the full canonical range (e.g. 0–1 for posterior).
      const knownKey = [...KNOWN_ANNOTATION_BOUNDS.keys()]
        .find(k => k.toLowerCase() === name.toLowerCase());
      if (knownKey && (def.dataType === 'real' || def.dataType === 'integer')) {
        const bounds = KNOWN_ANNOTATION_BOUNDS.get(knownKey);
        // If the canonical range is 0–1 but observed values exceed 1, treat the
        // annotation as a percentage (0–100 scale) instead.
        const effectiveBounds =
          (bounds.max === 1 && def.observedMax != null && def.observedMax > 1)
            ? { min: 0, max: 100 }
            : bounds;
        def.min = effectiveBounds.min;
        def.max = effectiveBounds.max;
        def.fixedBounds = true;
        // Assign semantic type based on fixed bounds range.
        if (effectiveBounds.min === 0 && effectiveBounds.max === 1) {
          def.dataType = 'proportion';
        } else if (effectiveBounds.min === 0 && effectiveBounds.max === 100) {
          def.dataType = 'percentage';
        }
        // observedMin/observedMax are preserved from inferAnnotationType.
      }
      // Attach formatters and observed range for convenient use by renderers.
      if (isNumericType(def.dataType)) {
        def.observedRange = (def.observedMax ?? def.max ?? 0) - (def.observedMin ?? def.min ?? 0);
        def.fmt      = makeAnnotationFormatter(def, 'ticks');
        def.fmtValue = makeAnnotationFormatter(def, 'value');
      }
      // Auto-flag well-known branch annotations (user can override in curator).
      const lowerName = name.toLowerCase();
      if ([...branchAnnotations].some(k => k.toLowerCase() === lowerName)) {
        def.isBranchAnnotation = true;
      }
      // Mutations always describe the branch above the node they are stored on.
      if (getEffectiveAnnotationType(def) === 'mutation') {
        def.isBranchAnnotation = true;
        // Occurrences of each mutation in the tree (for colouring by count).
        def.valueCounts = countMutationValues(items, name);
      }

      // The annotation key 'date' should always be promoted to dataType 'date'
      // when all values are recognisable date strings or plausible integer years.
      if (name === 'date' && def.dataType !== 'date') {
        const strVals = values.map(v => String(v));
        if (strVals.every(isDateString)) {
          const distinct = [...new Set(strVals)].sort(compareDateStrings);
          def.dataType = 'date';
          def.values   = distinct;
          def.min      = distinct[0];
          def.max      = distinct[distinct.length - 1];
          delete def.observedMin;
          delete def.observedMax;
          delete def.observedRange;
          delete def.fmt;
          delete def.fmtValue;
          delete def.fixedBounds;
        }
      }

      schema.set(name, def);
    }
  }

  // ── BEAST annotation grouping ───────────────────────────────────────────
  // Pass 1: suffix-based grouping for non-HPD BEAST annotations.
  for (const [name, def] of schema) {
    for (const [suffix, label] of BEAST_SUFFIXES) {
      if (name.endsWith(suffix)) {
        const base = name.slice(0, -suffix.length);
        if (schema.has(base)) {
          def.groupMember = base;
          const baseDef = schema.get(base);
          baseDef.group = baseDef.group || {};
          baseDef.group[label] = name;
        }
        break;
      }
    }
  }

  // ── Synthesize missing base keys from _mean ────────────────────────────
  // Must run before HPD Pass 2 so that synthesised base keys (e.g. 'height'
  // created from 'height_mean') are present when HPDs are grouped.
  {
    const orphanedBases = new Map();
    for (const name of schema.keys()) {
      for (const [suffix, label] of BEAST_SUFFIXES) {
        if (name.endsWith(suffix)) {
          const base = name.slice(0, -suffix.length);
          if (!schema.has(base)) {
            if (!orphanedBases.has(base)) orphanedBases.set(base, new Map());
            orphanedBases.get(base).set(label, name);
          }
          break;
        }
      }
    }

    for (const [base, members] of orphanedBases) {
      if (!members.has('mean')) continue;
      const meanKey = base + '_mean';
      const meanDef = schema.get(meanKey);
      if (!meanDef) continue;

      const synth = { ...meanDef, name: base, group: {}, dataKey: meanKey };

      for (const [label, key] of members) {
        synth.group[label] = key;
        schema.get(key).groupMember = base;
      }

      const firstMemberKey = members.values().next().value;
      const entries = [...schema];
      schema.clear();
      for (const [k, v] of entries) {
        if (k === firstMemberKey) schema.set(base, synth);
        schema.set(k, v);
      }
    }
  }

  // Pass 2: regex-based grouping for HPD annotations with any percentage.
  // Runs after synthesis so base keys created from _mean are already present.
  // Matches _95%_HPD, _90%_HPD, _99%_HPD, _97.5%_HPD, _97_5%_HPD, etc.
  // Works for any annotation base (height, rate, clock.rate, …). Case-insensitive.
  const HPD_SUFFIX_RE = /_(\d+(?:[._]\d+)?)%_HPD$/i;
  for (const [name, def] of schema) {
    const m = HPD_SUFFIX_RE.exec(name);
    if (!m) continue;
    const base = name.slice(0, -m[0].length);
    if (!schema.has(base)) continue;
    const pct = parseFloat(m[1].replace('_', '.'));
    def.groupMember = base;
    def.label = `${pct}% HPD`;   // e.g. "95% HPD", "99% HPD"
    const baseDef = schema.get(base);
    baseDef.group = baseDef.group || {};
    baseDef.group.hpds = baseDef.group.hpds || [];
    baseDef.group.hpds.push({ pct, key: name });
  }
  // Resolve group.hpd to the preferred HPD: 95% if present, otherwise highest.
  for (const [, def] of schema) {
    if (!def.group?.hpds?.length) continue;
    def.group.hpds.sort((a, b) => b.pct - a.pct);  // highest percentage first
    const preferred = def.group.hpds.find(h => h.pct === 95) ?? def.group.hpds[0];
    def.group.hpd = preferred.key;
  }

  // ── KDE / curve grouping ───────────────────────────────────────────────
  // Keys like height_KDE are treated as curve-style annotations for node bars.
  const KDE_SUFFIX_RE = /_(kde)$/i;
  for (const [name, def] of schema) {
    const m = KDE_SUFFIX_RE.exec(name);
    if (!m) continue;
    const base = name.slice(0, -m[0].length);
    if (!schema.has(base)) continue;
    def.groupMember = base;
    def.label = 'KDE';
    const baseDef = schema.get(base);
    baseDef.group = baseDef.group || {};
    baseDef.group.curves = baseDef.group.curves || [];
    baseDef.group.curves.push({ key: name, label: 'KDE' });
  }

  for (const [, def] of schema) {
    if (!def.group?.curves?.length) continue;
    def.group.curve = def.group.curves[0].key;
  }

  return schema;
}

// ── Delimited text parser ─────────────────────────────────────────────────

/**
 * Parse CSV or TSV text into { headers, rows }.
 * Auto-detects delimiter by comparing tab vs comma count in the first line.
 */
export function parseDelimited(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };

  const firstLine  = lines[0];
  const tabCount   = (firstLine.match(/\t/g)  || []).length;
  const commaCount = (firstLine.match(/,/g)   || []).length;
  const delimiter  = tabCount >= commaCount ? '\t' : ',';

  function parseLine(line) {
    if (delimiter === '\t') return line.split('\t').map(v => v.trim());
    const result = []; let cur = '', inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++; } else inQ = !inQ;
      } else if (ch === ',' && !inQ) {
        result.push(cur.trim()); cur = '';
      } else { cur += ch; }
    }
    result.push(cur.trim());
    return result;
  }

  const headers = parseLine(lines[0]);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseLine(lines[i]);
    if (vals.every(v => !v)) continue;
    const obj = {};
    headers.forEach((h, j) => { obj[h] = vals[j] ?? ''; });
    rows.push(obj);
  }
  return { headers, rows };
}
