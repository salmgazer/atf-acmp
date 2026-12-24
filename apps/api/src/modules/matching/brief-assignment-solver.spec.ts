import { solveBriefAssignment } from "./brief-assignment-solver";

describe("Brief allocation objectives", () => {
  it("prefers a newly added brief or a less-used sector only when total fit remains equal", () => {
    const candidates = [{ teamId: "t", briefId: "busy", score: 40 }, { teamId: "t", briefId: "new", score: 40 }];
    const capacities = [{ briefId: "busy", availableSlots: 2, currentTeams: 12, verticalId: "health", verticalCurrentTeams: 100 },
      { briefId: "new", availableSlots: 2, currentTeams: 0, verticalId: "education", verticalCurrentTeams: 2 }];
    expect(solveBriefAssignment(candidates, capacities, true)[0].briefId).toBe("new");
    expect(solveBriefAssignment([{ ...candidates[0], score: 41 }, candidates[1]], capacities, true)[0].briefId).toBe("busy");
    capacities[0].currentTeams = 0;
    expect(solveBriefAssignment(candidates, capacities, true)[0].briefId).toBe("new");
  });
  it("moves flexible teams to alternatives so restricted teams can also receive a brief", () => {
    const candidates = [{ teamId: "mixed", briefId: "ghana", score: 53 }, { teamId: "mixed", briefId: "nigeria", score: 32 }, { teamId: "ghana-only", briefId: "ghana", score: 40 }];
    expect(solveBriefAssignment(candidates, [{ briefId: "ghana", availableSlots: 1, currentTeams: 0 }, { briefId: "nigeria", availableSlots: 1, currentTeams: 0 }], true)).toEqual(expect.arrayContaining([candidates[1], candidates[2]]));
  });
  it("balances equally suitable allocations using existing occupancy without sacrificing a better score", () => {
    const capacities = [{ briefId: "busy", availableSlots: 2, currentTeams: 3 }, { briefId: "empty", availableSlots: 2, currentTeams: 0 }];
    const tied = [{ teamId: "team", briefId: "busy", score: 40 }, { teamId: "team", briefId: "empty", score: 40 }];
    expect(solveBriefAssignment(tied, capacities, false)[0].briefId).toBe("busy");
    expect(solveBriefAssignment(tied, capacities, true)[0].briefId).toBe("empty");
    expect(solveBriefAssignment([{ ...tied[0], score: 41 }, tied[1]], capacities, true)[0].briefId).toBe("busy");
  });
  it("returns deterministic results independent of database row order and supports no candidates", () => {
    const candidates = ["b", "a"].flatMap(teamId => ["y", "x"].map(briefId => ({ teamId, briefId, score: 1 })));
    const capacities = ["y", "x"].map(briefId => ({ briefId, availableSlots: 1, currentTeams: 0 }));
    expect(solveBriefAssignment(candidates, capacities, true)).toEqual(solveBriefAssignment([...candidates].reverse(), [...capacities].reverse(), true));
    expect(solveBriefAssignment([], capacities, true)).toEqual([]);
    expect(solveBriefAssignment(candidates, [], true)).toEqual([]);
  });
  it("agrees with exhaustive enumeration for small country/availability/score combinations", () => {
    let seed = 4291;
    const random = (max: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed % max; };
    for (let trial = 0; trial < 120; trial++) {
      const teams = ["a", "b", "c"];
      const capacities = ["x", "y", "z"].map(briefId => ({ briefId, availableSlots: random(3), currentTeams: random(4) }));
      const candidates = teams.flatMap(teamId => capacities.flatMap(brief => random(3) ? [{ teamId, briefId: brief.briefId, score: random(7) }] : []));
      for (const balance of [false, true]) {
        const objective = (chosen: typeof candidates) => [chosen.length, chosen.reduce((sum, item) => sum + item.score, 0), balance ? -capacities.reduce((sum, brief) => sum + (brief.currentTeams + chosen.filter(item => item.briefId === brief.briefId).length) ** 2, 0) : 0];
        let best = [-1, -1, -Infinity];
        const better = (a: number[], b: number[]) => a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])));
        const enumerate = (index: number, chosen: typeof candidates) => {
          if (index === teams.length) { const value = objective(chosen); if (better(value, best)) best = value; return; }
          enumerate(index + 1, chosen);
          for (const candidate of candidates.filter(item => item.teamId === teams[index])) {
            const available = capacities.find(brief => brief.briefId === candidate.briefId)!.availableSlots;
            if (chosen.filter(item => item.briefId === candidate.briefId).length < available) enumerate(index + 1, [...chosen, candidate]);
          }
        };
        enumerate(0, []);
        const result = solveBriefAssignment(candidates, capacities, balance);
        expect(objective(result)).toEqual(best);
        expect(new Set(result.map(item => item.teamId)).size).toBe(result.length);
      }
    }
  });
});
