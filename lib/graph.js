'use strict';
// Local files and remote snapshots share a schema. The size limit is mirror-only.
const TYPES = ['event', 'project', 'decision', 'idea', 'person', 'note'];

function validateGraph(graph, invalid) {
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  const field = (value, limit) => typeof value === 'string' && value.trim() && value.length <= limit;
  if (!record(graph) || !record(graph.nodes) || !Array.isArray(graph.links) ||
      !Number.isSafeInteger(graph.counter) || graph.counter < 0 || graph.counter >= Number.MAX_SAFE_INTEGER) invalid();
  for (const [id, node] of Object.entries(graph.nodes)) {
    if (!/^m[1-9]\d*$/.test(id) || Number(id.slice(1)) > graph.counter ||
        !record(node) || node.id !== id || !TYPES.includes(node.type) ||
        !field(node.title, 120) || !field(node.summary, 1500) ||
        !Array.isArray(node.tags) || node.tags.length > 10 || node.tags.some(tag => typeof tag !== 'string') ||
        typeof node.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(node.date) ||
        !field(node.created, 64)) invalid();
  }
  const known = id => typeof id === 'string' && Object.hasOwn(graph.nodes, id);
  for (const link of graph.links) {
    if (!record(link) || !known(link.from) || !known(link.to) || !field(link.relation, 60)) invalid();
  }
}

module.exports = { TYPES, validateGraph };
