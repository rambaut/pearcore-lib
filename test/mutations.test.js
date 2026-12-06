// Tests for the 'mutation' annotation type.  Run with:  npm test  (node --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  parseMutation, isMutationString, compareMutations, reverseMutation,
  splitMutationString, inferAnnotationType, buildAnnotationSchema,
  isDiscreteAnnotationType, getEffectiveAnnotationType,
} from '../js/annotation-utils.js';
import { parseNewick } from '../js/tree-io.js';
import { fromNestedRoot, rerootOnGraph } from '../js/tree-graph.js';

test('parseMutation accepts plain, gene-prefixed, stop and gap forms', () => {
  assert.deepEqual(parseMutation('A82V'),    { gene: '',   from: 'A', pos: 82,  to: 'V' });
  assert.deepEqual(parseMutation('GP:A82V'), { gene: 'GP', from: 'A', pos: 82,  to: 'V' });
  assert.deepEqual(parseMutation('Q57*'),    { gene: '',   from: 'Q', pos: 57,  to: '*' });
  assert.deepEqual(parseMutation('a1203-'),  { gene: '',   from: 'a', pos: 1203, to: '-' });
});

test('parseMutation rejects non-mutations', () => {
  for (const v of ['A82', '82V', 'AV', 'AB82V', 'A82VV', 'A8.2V', 'clade', '', 'GP:', 'A-82V', 12, null]) {
    assert.equal(parseMutation(v), null, String(v));
    assert.equal(isMutationString(v), false, String(v));
  }
});

test('compareMutations orders by gene, numeric site, ancestral, descendant', () => {
  const sorted = ['NP:A5T', 'A82V', 'GP:T10A', 'A9T', 'A82T', 'C82T', 'GP:A9T', 'A100*']
    .sort(compareMutations);
  assert.deepEqual(sorted,
    ['A9T', 'A82T', 'A82V', 'C82T', 'A100*', 'GP:A9T', 'GP:T10A', 'NP:A5T']);
});

test('reverseMutation swaps the states and keeps the gene', () => {
  assert.equal(reverseMutation('A82V'), 'V82A');
  assert.equal(reverseMutation('GP:A82V'), 'GP:V82A');
  assert.deepEqual(reverseMutation(['A82V', 'Q57*']), ['V82A', '*57Q']);
  assert.equal(reverseMutation('clade'), 'clade');
  assert.equal(reverseMutation(undefined), undefined);
});

test('splitMutationString splits on , ; | and whitespace, all-or-nothing', () => {
  assert.deepEqual(splitMutationString('A82V;T12I'), ['A82V', 'T12I']);
  assert.deepEqual(splitMutationString('A82V, GP:T12I | C5T  G7A'), ['A82V', 'GP:T12I', 'C5T', 'G7A']);
  assert.deepEqual(splitMutationString('A82V'), ['A82V']);
  assert.equal(splitMutationString('A82V;other'), null);
  assert.equal(splitMutationString(''), null);
});

test('inferAnnotationType detects mutations ahead of categorical', () => {
  const def = inferAnnotationType(['A82V', 'A9T', 'A82V']);
  assert.equal(def.dataType, 'mutation');
  assert.deepEqual(def.values, ['A9T', 'A82V']);
  assert.equal(inferAnnotationType(['A82V', 'clade1']).dataType, 'categorical');
  assert.equal(inferAnnotationType(['1', '2']).dataType, 'integer');
});

const items = anns => anns.map(a => ({ annotations: a }));

test('schema: scalar mutation annotation is discrete and a branch annotation', () => {
  const schema = buildAnnotationSchema(items([{ m: 'A82V' }, { m: 'A9T' }, { other: 'x' }]));
  const def = schema.get('m');
  assert.equal(def.dataType, 'mutation');
  assert.deepEqual(def.values, ['A9T', 'A82V']);
  assert.equal(def.isBranchAnnotation, true);
  assert.equal(isDiscreteAnnotationType(def), true);
  assert.equal(schema.get('other').dataType, 'categorical');
  assert.equal(schema.get('other').isBranchAnnotation, undefined);
});

test('schema: list of mutations', () => {
  const schema = buildAnnotationSchema(items([{ m: ['A82V', 'GP:T3C'] }, { m: ['A9T'] }, { m: [] }]));
  const def = schema.get('m');
  assert.equal(def.dataType, 'list');
  assert.equal(getEffectiveAnnotationType(def), 'mutation');
  assert.deepEqual(def.values, ['A9T', 'A82V', 'GP:T3C']);
  assert.equal(def.isBranchAnnotation, true);
  assert.equal(isDiscreteAnnotationType(def), true);
});

test('schema: delimited strings become lists in place, idempotently', () => {
  const its = items([{ m: 'A82V;T12I' }, { m: 'A9T' }, { m: '?' }, {}]);
  for (let pass = 0; pass < 2; pass++) {
    const def = buildAnnotationSchema(its).get('m');
    assert.equal(def.dataType, 'list');
    assert.equal(getEffectiveAnnotationType(def), 'mutation');
    assert.deepEqual(def.values, ['A9T', 'T12I', 'A82V']);
    assert.deepEqual(its[0].annotations.m, ['A82V', 'T12I']);
    assert.deepEqual(its[1].annotations.m, ['A9T']);
    assert.equal(its[2].annotations.m, '?');
  }
});

test('schema: a delimited string with a non-mutation token is left alone', () => {
  const its = items([{ m: 'A82V;T12I' }, { m: 'A9T;unknown' }]);
  const def = buildAnnotationSchema(its).get('m');
  assert.equal(def.dataType, 'categorical');
  assert.equal(its[0].annotations.m, 'A82V;T12I');
});

test('schema: lists of ordinary categories are unchanged', () => {
  const def = buildAnnotationSchema(items([{ c: ['b', 'a'] }, { c: ['c'] }])).get('c');
  assert.equal(def.dataType, 'list');
  assert.equal(def.elementType.dataType, 'categorical');
  assert.deepEqual(def.values, ['a', 'b', 'c']);
  assert.equal(def.isBranchAnnotation, undefined);
});

test('parseNewick keeps unquoted GENE:mutation values together', () => {
  const root = parseNewick('((A[&m={GP:A82V,T12I}]:1,B[&m=NP:C5T,x=2]:1)[&m="GP:Q1*"]:1,C:2);');
  const [ab, c] = root.children;
  const [a, b] = ab.children;
  assert.deepEqual(a.annotations.m, ['GP:A82V', 'T12I']);
  assert.equal(a.length, 1);
  assert.equal(b.annotations.m, 'NP:C5T');
  assert.equal(b.annotations.x, 2);
  assert.equal(ab.annotations.m, 'GP:Q1*');
  assert.equal(c.length, 2);
});

// ((A,B)AB,(C,D)CD) with mutations on every branch.
function rerootFixture() {
  const nwk = '((A[&m={A1C}]:1,B[&m={A2C}]:1)[&m={A3C}]:1,(C[&m={A4C}]:1,D[&m={A5C}]:1)[&m={A6C}]:1);';
  const graph = fromNestedRoot(parseNewick(nwk));
  const byName = name => graph.nodes.find(n => n.name === name);
  const parentOf = n => graph.nodes[n.adjacents[0]];
  return { graph, byName, parentOf };
}

test('reroot reverses mutations on the path and merges the old root branch', () => {
  const { graph, byName, parentOf } = rerootFixture();
  const A = byName('A'), B = byName('B'), C = byName('C');
  const AB = parentOf(A), CD = parentOf(C);
  assert.equal(graph.annotationSchema.get('m').isBranchAnnotation, true);

  rerootOnGraph(graph, A.origId, 0.5);

  // A's own branch is untouched; B's and the C/D tips' are off the path.
  assert.deepEqual(A.annotations.m, ['A1C']);
  assert.deepEqual(B.annotations.m, ['A2C']);
  assert.deepEqual(C.annotations.m, ['A4C']);
  // AB is now the parent end of the joined AB–CD branch: its old root-half
  // mutation is reversed and added to CD's.
  assert.equal(AB.annotations.m, undefined);
  assert.deepEqual(CD.annotations.m, ['C3A', 'A6C']);
  assert.equal(parentOf(CD), AB);
  assert.deepEqual(graph.annotationSchema.get('m').values,
    ['A1C', 'A2C', 'C3A', 'A4C', 'A5C', 'A6C']);
});

test('reroot deeper in the tree reverses each path branch', () => {
  const nwk = '(((A[&m={A1C}]:1,B[&m={A2C}]:1)[&m={A3C}]:1,E[&m={A7C}]:1)[&m={A8C}]:1,(C[&m={A4C}]:1,D[&m={A5C}]:1)[&m={A6C}]:1);';
  const graph = fromNestedRoot(parseNewick(nwk));
  const byName = name => graph.nodes.find(n => n.name === name);
  const A = byName('A'), E = byName('E'), C = byName('C');
  const AB = graph.nodes[A.adjacents[0]];
  const ABE = graph.nodes[E.adjacents[0]];
  const CD = graph.nodes[C.adjacents[0]];

  rerootOnGraph(graph, A.origId, 0.5);

  assert.equal(AB.annotations.m, undefined);          // root-adjacent parent end
  assert.deepEqual(ABE.annotations.m, ['C3A']);      // AB–ABE branch, reversed
  assert.deepEqual(CD.annotations.m, ['A6C', 'C8A']); // joined old root branch
  assert.deepEqual(E.annotations.m, ['A7C']);
});

test('reroot within the root branch leaves mutations alone', () => {
  const { graph, byName, parentOf } = rerootFixture();
  const AB = parentOf(byName('A')), CD = parentOf(byName('C'));
  rerootOnGraph(graph, AB.origId, 0.25);
  assert.deepEqual(AB.annotations.m, ['A3C']);
  assert.deepEqual(CD.annotations.m, ['A6C']);
});

test('reroot merging two single-valued mutations promotes the annotation to a list', () => {
  const nwk = '((A[&m=A1C]:1,B[&m=A2C]:1)[&m=A3C]:1,(C[&m=A4C]:1,D:1)[&m=A6C]:1);';
  const graph = fromNestedRoot(parseNewick(nwk));
  const A = graph.nodes.find(n => n.name === 'A');
  const C = graph.nodes.find(n => n.name === 'C');
  const CD = graph.nodes[C.adjacents[0]];
  assert.equal(graph.annotationSchema.get('m').dataType, 'mutation');

  rerootOnGraph(graph, A.origId, 0.5);

  const def = graph.annotationSchema.get('m');
  assert.equal(def.dataType, 'list');
  assert.equal(getEffectiveAnnotationType(def), 'mutation');
  assert.deepEqual(CD.annotations.m, ['C3A', 'A6C']);
  assert.deepEqual(A.annotations.m, ['A1C']);
  assert.deepEqual(def.values, ['A1C', 'A2C', 'C3A', 'A4C', 'A6C']);
});

test('reroot still moves ordinary branch annotations unreversed', () => {
  const nwk = '(((A:1,B:1)[&support=90]:1,E:1)[&support=80]:1,(C:1,D:1)[&support=70]:1);';
  const graph = fromNestedRoot(parseNewick(nwk));
  const A = graph.nodes.find(n => n.name === 'A');
  const E = graph.nodes.find(n => n.name === 'E');
  const ABE = graph.nodes[E.adjacents[0]];
  rerootOnGraph(graph, A.origId, 0.5);
  assert.equal(ABE.annotations.support, 90);
});

// ── Colouring ────────────────────────────────────────────────────────────────
import { buildMutationColourScale, mutationPartLabel, getCategoricalPalette, getSequentialPalette } from '../js/palettes.js';

const MUTS = ['A9T', 'A82V', 'GP:A9T', 'GP:C82T', 'NP:T5a'];

test('mutation colours: whole mutation gives one colour and legend row each', () => {
  const pal = getCategoricalPalette();
  const { colours, entries } = buildMutationColourScale(MUTS, '');
  assert.equal(colours.get('A9T'), pal[0]);
  assert.equal(colours.get('A82V'), pal[1]);
  assert.deepEqual(entries.map(e => e.label), MUTS);
  const rev = buildMutationColourScale(MUTS, '', undefined, true);
  assert.equal(rev.colours.get('A9T'), pal[pal.length - 1]);
});

test('mutation colours: by gene, ancestral, descendant and site', () => {
  const pal = getCategoricalPalette();
  const gene = buildMutationColourScale(MUTS, 'mutation-gene');
  assert.deepEqual(gene.entries.map(e => e.label), ['(no gene)', 'GP', 'NP']);
  assert.equal(gene.colours.get('A9T'), gene.colours.get('A82V'));
  assert.equal(gene.colours.get('GP:A9T'), pal[1]);
  assert.notEqual(gene.colours.get('A9T'), gene.colours.get('GP:A9T'));

  const anc = buildMutationColourScale(MUTS, 'mutation-ancestral');
  assert.deepEqual(anc.entries.map(e => e.label), ['A', 'C', 'T']);
  assert.equal(anc.colours.get('A9T'), anc.colours.get('GP:A9T'));

  const desc = buildMutationColourScale(MUTS, 'mutation-descendant');
  assert.deepEqual(desc.entries.map(e => e.label), ['A', 'T', 'V']);   // 'a' folded to 'A'
  assert.equal(desc.colours.get('A9T'), desc.colours.get('GP:C82T'));

  const change = buildMutationColourScale(MUTS, 'mutation-change');
  assert.deepEqual(change.entries.map(e => e.label), ['A→T', 'A→V', 'C→T', 'T→A']);  // observed pairs only
  assert.equal(change.colours.get('A9T'), change.colours.get('GP:A9T'));
  assert.notEqual(change.colours.get('A9T'), change.colours.get('A82V'));

  const site = buildMutationColourScale(MUTS, 'mutation-site');
  assert.deepEqual(site.entries.map(e => e.label), ['5', '9', '82']);  // numeric order
  assert.equal(site.colours.get('A82V'), site.colours.get('GP:C82T'));
  assert.equal(site.colours.get('NP:T5a'), pal[0]);
});

test('mutation colours: continuous site spans the sequential palette', () => {
  const stops = getSequentialPalette();
  const { colours, entries } = buildMutationColourScale(MUTS, 'mutation-site-continuous');
  const rgb = hex => { const n = parseInt(hex.slice(1), 16); return `rgb(${n >> 16},${(n >> 8) & 255},${n & 255})`; };
  assert.equal(colours.get('NP:T5a'), rgb(stops[0]));
  assert.equal(colours.get('A82V'), rgb(stops[stops.length - 1]));
  assert.equal(entries.length, 3);
  const rev = buildMutationColourScale(MUTS, 'mutation-site-continuous', undefined, true);
  assert.equal(rev.colours.get('NP:T5a'), rgb(stops[stops.length - 1]));
});

test('mutationPartLabel agrees with the legend entries of every colour mode', () => {
  for (const mode of ['', 'mutation-gene', 'mutation-ancestral', 'mutation-descendant',
                      'mutation-change', 'mutation-site', 'mutation-site-continuous']) {
    const labels = new Set(buildMutationColourScale(MUTS, mode).entries.map(e => e.label));
    for (const m of MUTS) assert.ok(labels.has(mutationPartLabel(m, mode)), `${mode} ${m}`);
  }
  assert.equal(mutationPartLabel('GP:C82T', 'mutation-change'), 'C→T');
  assert.equal(mutationPartLabel('A9T', 'mutation-gene'), '(no gene)');
  assert.equal(mutationPartLabel('NP:T5a', 'mutation-site'), '5');
  assert.equal(mutationPartLabel('clade', 'mutation-site'), null);
});
