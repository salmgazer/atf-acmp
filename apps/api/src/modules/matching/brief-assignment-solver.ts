export interface AssignmentCandidate { teamId: string; briefId: string; score: number }
export interface AssignmentCapacity { briefId: string; availableSlots: number; currentTeams: number; verticalId?: string; verticalCurrentTeams?: number }
interface Edge { to: number; reverse: number; capacity: number; cost: number }

/** Maximum-cardinality, maximum-score assignment. Balance is a tie-breaker on
 * equally good complete allocations, including current brief and vertical loads.
 * Residual paths can move flexible teams to make space for restricted teams.
 */
export function solveBriefAssignment<T extends AssignmentCandidate>(candidates: T[], capacities: AssignmentCapacity[], balance: boolean): T[] {
  const teamIds = [...new Set(candidates.map(candidate => candidate.teamId))].sort();
  const briefs = [...capacities].filter(brief => brief.availableSlots > 0).sort((a, b) => a.briefId.localeCompare(b.briefId));
  const verticalIds = balance ? [...new Set(briefs.flatMap(b => b.verticalId ? [b.verticalId] : []))].sort() : [];
  const source = 0, firstTeam = 1, firstBrief = firstTeam + teamIds.length, firstVertical = firstBrief + briefs.length, sink = firstVertical + verticalIds.length;
  const graph: Edge[][] = Array.from({ length: sink + 1 }, () => []);
  const add = (from: number, to: number, capacity: number, cost: number) => {
    const edge = { to, reverse: graph[to].length, capacity, cost };
    graph[from].push(edge);
    graph[to].push({ to: from, reverse: graph[from].length - 1, capacity: 0, cost: -cost });
    return edge;
  };
  const teams = new Map(teamIds.map((id, index) => [id, firstTeam + index]));
  const briefNodes = new Map(briefs.map((brief, index) => [brief.briefId, firstBrief + index]));
  const verticalNodes = new Map(verticalIds.map((id, index) => [id, firstVertical + index]));
  const n = teamIds.length, maxExisting = Math.max(0, ...briefs.map(brief => brief.currentTeams));
  const maxVertical = Math.max(0, ...briefs.map(brief => brief.verticalCurrentTeams || 0));
  // A single score point outweighs every possible distribution tie-break combined.
  const scoreScale = balance ? n * (2 * (maxExisting + n) + 1 + 2 * (maxVertical + n) + 1) + 1 : 1;
  if (!Number.isSafeInteger(scoreScale * 100 * Math.max(1, n))) throw new Error("Assignment batch exceeds exact scoring bounds; split the batch");
  for (const node of teams.values()) add(source, node, 1, 0);
  for (const brief of briefs) {
    const node = briefNodes.get(brief.briefId)!;
    const slots = Math.min(n, Math.max(0, Math.floor(brief.availableSlots)));
    const target = brief.verticalId ? verticalNodes.get(brief.verticalId) ?? sink : sink;
    if (!balance) add(node, sink, slots, 0);
    else for (let slot = 0; slot < slots; slot++) add(node, target, 1, 2 * (brief.currentTeams + slot) + 1);
  }
  for (const [verticalId, node] of verticalNodes) {
    const existing = Math.max(0, ...briefs.filter(b => b.verticalId === verticalId).map(b => b.verticalCurrentTeams || 0));
    for (let slot = 0; slot < n; slot++) add(node, sink, 1, 2 * (existing + slot) + 1);
  }
  const links = [...candidates].sort((a, b) => a.teamId.localeCompare(b.teamId) || a.briefId.localeCompare(b.briefId)).flatMap(candidate => {
    const target = briefNodes.get(candidate.briefId);
    return target === undefined ? [] : [{ candidate, edge: add(teams.get(candidate.teamId)!, target, 1, -Math.round(candidate.score) * scoreScale) }];
  });

  // Initial shortest paths establish potentials for negative score edges.
  const potential = Array(graph.length).fill(Infinity) as number[];
  potential[source] = 0;
  const pending = [source], queued = new Set(pending);
  for (let index = 0; index < pending.length; index++) {
    const node = pending[index]; queued.delete(node);
    for (const edge of graph[node]) if (edge.capacity && potential[edge.to] > potential[node] + edge.cost) {
      potential[edge.to] = potential[node] + edge.cost;
      if (!queued.has(edge.to)) { pending.push(edge.to); queued.add(edge.to); }
    }
  }
  for (let node = 0; node < potential.length; node++) if (!Number.isFinite(potential[node])) potential[node] = 0;

  while (true) {
    const distance = Array(graph.length).fill(Infinity) as number[];
    const previous: Array<{ node: number; edge: number } | undefined> = Array(graph.length);
    distance[source] = 0;
    const heap: Array<[number, number]> = [];
    const push = (value: [number, number]) => {
      let index = heap.length; heap.push(value);
      while (index > 0) {
        const parent = (index - 1) >> 1;
        if (heap[parent][0] < value[0] || (heap[parent][0] === value[0] && heap[parent][1] <= value[1])) break;
        heap[index] = heap[parent]; index = parent;
      }
      heap[index] = value;
    };
    const pop = () => {
      const first = heap[0], last = heap.pop()!;
      if (heap.length) {
        let index = 0;
        while (index * 2 + 1 < heap.length) {
          let child = index * 2 + 1;
          if (child + 1 < heap.length && (heap[child + 1][0] < heap[child][0] || (heap[child + 1][0] === heap[child][0] && heap[child + 1][1] < heap[child][1]))) child++;
          if (last[0] < heap[child][0] || (last[0] === heap[child][0] && last[1] <= heap[child][1])) break;
          heap[index] = heap[child]; index = child;
        }
        heap[index] = last;
      }
      return first;
    };
    push([0, source]);
    while (heap.length) {
      const [cost, node] = pop();
      if (cost !== distance[node]) continue;
      for (const [index, edge] of graph[node].entries()) {
        if (!edge.capacity) continue;
        const next = cost + edge.cost + potential[node] - potential[edge.to];
        if (next >= distance[edge.to]) continue;
        distance[edge.to] = next;
        previous[edge.to] = { node, edge: index };
        push([next, edge.to]);
      }
    }
    if (!previous[sink]) break;
    for (let node = 0; node < graph.length; node++) if (Number.isFinite(distance[node])) potential[node] += distance[node];
    for (let node = sink; node !== source;) {
      const step = previous[node]!, edge = graph[step.node][step.edge];
      edge.capacity--; graph[node][edge.reverse].capacity++; node = step.node;
    }
  }
  return links.filter(link => link.edge.capacity === 0).map(link => link.candidate);
}
