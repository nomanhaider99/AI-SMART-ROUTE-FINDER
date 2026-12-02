# Smart Traffic Route Finder

**Draft report for AI Theory and AI Lab**

|                     |                     |
| ------------------- | ------------------- |
| Student name        | _[your name]_       |
| Registration number | _[number]_          |
| Course and section  | _[course, section]_ |
| Instructor          | _[instructor]_      |
| Submission date     | _[date]_            |

---

## Contents

1. [Problem statement](#1-problem-statement)
2. [Problem formulation](#2-problem-formulation)
3. [Modelling the road network as a graph](#3-modelling-the-road-network-as-a-graph)
4. [Search algorithms](#4-search-algorithms)
5. [Traffic model](#5-traffic-model)
6. [System overview](#6-system-overview)
7. [Experiments](#7-experiments)
8. [Screenshots](#8-screenshots)
9. [Limitations](#9-limitations)
10. [Future work](#10-future-work)
11. [Conclusion](#11-conclusion)

---

## 1. Problem statement

Choosing a route through a large city is harder than finding the shortest line on a map. The
road network has tens of thousands of intersections, many roads are one-way, congestion changes
with the time of day, and a road may be closed. A useful route finder has to answer two
different questions: _which route is best?_ and _how much work does it take to find it?_

This project builds a web application that finds routes on the real road network of central
Karachi using five classical AI search algorithms: breadth-first search, depth-first search,
uniform-cost search, greedy best-first search and A*. Users choose two points, an algorithm,
what "best" means (fastest or shortest) and when they will leave. The application shows the
route, the search statistics and an animation of the nodes each algorithm explored. Simulated
traffic and user-reported road closures change the edge costs, so the best route can change.

The objectives are to:

1. formulate route finding precisely as a search problem;
2. implement the algorithms over a real graph, with a heuristic whose properties can be proved;
3. compare the algorithms on solution quality and search effort; and
4. deliver the result as a tested, usable system.

## 2. Problem formulation

This section reproduces section 1A of the project plan.

| Element | Smart Traffic Route Finder |
|---|---|
| **Initial state** | The intersection node where the user starts |
| **State space** | All road intersections (nodes) in the imported Karachi road graph, including dead ends and points where road attributes change |
| **Actions** | Drive along an outgoing road segment (edge) from the current node |
| **Transition model** | Applying an action moves the agent to that edge's destination node |
| **Goal test** | Current node equals the destination node, checked when the node is expanded (same for all algorithms) |
| **Path cost** | Sum of edge costs: travel time in "fastest" mode (free-flow time x congestion multiplier x incident slowdown, if any), length in "shortest" mode. Closed edges are excluded |
| **Heuristic h(n)** | Haversine distance to goal / max network speed (time mode) or Haversine distance (distance mode). Admissible and consistent, so A* with a closed set stays optimal |
| **Solution** | A sequence of edges (a path) from start to goal; optimal if its cost is minimal |

### 2.1 The cost function

For a road segment (edge) _e_:

```
free_flow_time(e) = length_m(e) / (speed_limit_kmh(e) / 3.6)                     [seconds]
travel_time(e, t) = free_flow_time(e) × congestion(e, t) × incident(e, t)
cost(e, t)        = travel_time(e, t)     in "fastest" mode
                  = length_m(e)           in "shortest" mode
a closed edge is not an action (equivalently, its cost is infinite)
```

_t_ is the departure time. Conditions are fixed at _t_ for the whole search.

### 2.2 The goal test

The goal test is applied when a node is **expanded** (taken from the frontier), not when it is
first generated. For uniform-cost search and A* this is required for optimality: the first time
the goal is generated it may have been reached by an expensive path, with a cheaper one still
waiting in the frontier. Applying the same rule to all five algorithms keeps "nodes expanded"
comparable between them.

### 2.3 The heuristic is admissible

Let _g_ be the goal, _d(a, b)_ the haversine (great-circle) distance, and _v_max_ the highest
speed limit of any edge in the graph (100 km/h ≈ 27.8 m/s in the imported graph).

- Time mode: _h(n) = d(n, g) / v_max_
- Distance mode: _h(n) = d(n, g)_

**Claim:** _h(n) ≤ h\*(n)_, where _h\*(n)_ is the true cheapest cost from _n_ to _g_.

**Proof (time mode).** Take any path _n = u₀, u₁, …, u_k = g_ that uses open edges. Let edge
_i_ have length _ℓ_i_, speed _v_i_ and combined multiplier _m_i_. Three facts hold:

1. _ℓ_i ≥ d(u_i, u_{i+1})_: a road is at least as long as the great circle between its ends;
2. _v_i ≤ v_max_: no edge is faster than the speed the heuristic uses;
3. _m_i ≥ 1_: neither traffic nor an incident can make a road faster than free flow.

Therefore

```
cost(path) = Σ (ℓ_i / v_i) × m_i
           ≥ Σ  ℓ_i / v_max                         (facts 2 and 3)
           ≥ Σ  d(u_i, u_{i+1}) / v_max             (fact 1)
           ≥ d(n, g) / v_max                        (triangle inequality)
           = h(n)
```

This holds for every path, so it holds for the cheapest one. ∎ In distance mode the same
argument applies with facts 1 and the triangle inequality only. Closing an edge only removes
paths, so it can raise _h\*(n)_ but never lower it.

### 2.4 The heuristic is consistent

Admissibility alone is not enough here. The implementation keeps a **closed set** and never
re-expands a node, and A* is then guaranteed optimal only if the heuristic is **consistent**:
_h(u) ≤ cost(u, v) + h(v)_ for every edge _(u, v)_.

**Proof.** By the triangle inequality, _d(u, g) ≤ d(u, v) + d(v, g)_. In time mode, divide by
_v_max_:

```
h(u) ≤ d(u, v) / v_max + h(v) ≤ ℓ_uv / v_max + h(v) ≤ (ℓ_uv / v_uv) × m_uv + h(v)
     = cost(u, v) + h(v)
```

Distance mode follows from _d(u, v) ≤ ℓ_uv_. Also _h(g) = 0_. ∎

Because _h_ is consistent, the values _f(n) = g(n) + h(n)_ never decrease along a path. So when
A* expands a node, it has already found the cheapest path to it.

### 2.5 How the three conditions are guaranteed

Consistency rests on the following conditions, taken from section 1A:

**Conditions for a consistent heuristic** (each must be tested):

- Every edge's `length_m` is at least the Haversine distance between its end nodes (same formula and Earth radius, no rounding down).
- No edge speed exceeds the max network speed used in h(n).
- No traffic or incident multiplier, including jitter, is below 1.0.

In the implementation:

- The importer computes lengths with the **same** haversine function the heuristic uses, summed
  along the road's geometry, and never less than the straight line. The graph constructor
  rejects any edge shorter than that line.
- _v_max_ is computed from the loaded edges themselves.
- The cost function throws an error for any multiplier below 1.0, and the database has the same
  constraint.

Tests check consistency and admissibility on hundreds of random graphs against an independent
Bellman-Ford implementation. On the real graph, no violation was found in millions of edge
checks, with and without traffic. Comparisons allow for floating-point rounding (a relative
tolerance of 10⁻⁹).

### 2.6 Task environment

**Task environment (PEAS)**

- **Performance measure:** route cost (time or distance), search efficiency (nodes expanded, runtime), optimality.
- **Environment:** dynamic road network with time-varying congestion and closures; fully observable at query time, deterministic per query, discrete, known map.
- **Actuators:** the route output (polyline, ETA, directions).
- **Sensors:** traffic simulator and incident reports.

**Properties to discuss in the report:** single-agent, fully observable (per query), deterministic, sequential, semi-dynamic (traffic changes between queries, not during one search), discrete.

| Property                     | Why it applies                                                                                                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Single-agent                 | One route is planned at a time. Other drivers appear only as congestion, not as agents that react to the plan.                                                                       |
| Fully observable (per query) | When a search starts, the whole graph and the conditions for the departure time are known.                                                                                           |
| Deterministic                | Each action has exactly one outcome: driving an edge reaches its end node. The same query under the same conditions gives the same result, including tie-breaking.                   |
| Sequential                   | A choice of road affects which choices come later.                                                                                                                                   |
| Semi-dynamic                 | The world changes between queries (traffic, incidents), but conditions are frozen while one search runs. This is a modelling decision: real traffic would change during a long trip. |
| Discrete                     | Finite sets of states and actions. Costs are real numbers, but there are finitely many of them.                                                                                      |
| Known                        | The agent knows the rules: the map and how actions change the state.                                                                                                                 |

The agent is a **problem-solving agent**: it formulates the goal, searches for a complete
solution offline, and returns it. It does not replan while "driving"; a new query replans.

**Sensors and actuators in practice.** The only "sensors" are the traffic simulator and the
incident reports. The actuator is the returned route. The application returns the polyline, the
arrival time and the list of road segments; it does not produce turn-by-turn directions.

## 3. Modelling the road network as a graph

### 3.1 Data

Road data comes from OpenStreetMap through the Overpass API, for the box 24.780–24.970° N,
66.970–67.150° E, which covers Clifton, Saddar and Gulshan-e-Iqbal.

| Step                                        | Result at import                                                     |
| ------------------------------------------- | -------------------------------------------------------------------- |
| Drivable ways                               | 36,212                                                               |
| Node-to-node road segments inside the box   | 168,302                                                              |
| Segments removed as not strongly connected  | 2,005                                                                |
| Shape-only points merged into edge geometry | 63,639                                                               |
| Loop roads dropped                          | 19                                                                   |
| **Final graph**                             | **68,177 nodes and 191,124 directed edges** (average out-degree 2.8) |

### 3.2 Modelling decisions

- **Nodes** are junctions, dead ends, and points where the road type, street name or direction
  rules change. OpenStreetMap points that only trace a curve are not states: they are kept as
  edge **geometry** for drawing and for measuring length.
- **Edges** are directed. A two-way road becomes two edges; one-way streets and roundabouts get
  one. Each edge stores its length, road type, speed limit, name and polyline.
- **Drivable roads** are motorways down to residential streets. Service roads (driveways and
  parking aisles), private roads and reversible one-way roads are excluded.
- **Connectivity.** Only the largest **strongly connected component** is kept (found with an
  iterative version of Tarjan's algorithm), so every node can reach every other node. Without
  this, a click could snap to an isolated road and make routes impossible.
- **Parallel edges** can exist, so a solution is recorded as a sequence of edges, not only of
  nodes.

| Road type | Assumed speed (km/h) | Road type          | Assumed speed (km/h) |
| --------- | -------------------: | ------------------ | -------------------: |
| motorway  |                  100 | tertiary           |                   40 |
| trunk     |                   70 | unclassified, road |                   30 |
| primary   |                   60 | residential        |                   25 |
| secondary |                   50 | living_street      |                   15 |

Link roads have their own, lower speeds. OpenStreetMap `maxspeed` tags are not used.

### 3.3 Representation

The database stores the graph relationally. For searching, the API loads it once into an
**adjacency list** in memory; algorithms never query the database. Neighbours are sorted by
node id and edge id, which makes expansion order, and so every result, deterministic. Clicked
points are matched to the nearest node with a uniform spatial grid instead of scanning all
nodes.

## 4. Search algorithms

### 4.1 One search loop, five frontiers

All five algorithms are **graph search** and share one loop:

```
frontier ← {start}
while frontier is not empty:
    n ← frontier.take()
    if n is closed: continue
    close n; record it as explored
    if n = goal: return the path to n
    for each open edge (n, m) with m not closed:
        offer m to the frontier, remembering the edge used
return "no path"
```

Only the **frontier** differs: which waiting node comes out next.

| Algorithm         | Frontier                                  | Order                                  | Informed |
| ----------------- | ----------------------------------------- | -------------------------------------- | -------- |
| BFS               | FIFO queue; each node queued once         | fewest edges first                     | no       |
| DFS               | stack (no recursion)                      | most recently discovered first         | no       |
| UCS               | binary heap                               | lowest g(n)                            | no       |
| Greedy best-first | binary heap; first path to a node is kept | lowest h(n)                            | yes      |
| A*                | binary heap                               | lowest g(n) + h(n), ties to lower h(n) | yes      |

- The **priority queue** is a binary min-heap written for this project, with O(log n) insert
  and remove.
- Instead of "decrease-key", UCS and A* insert a new entry when they find a cheaper path.
  Out-of-date entries are skipped when they come out, because their node is already closed.
- Remaining ties are broken by insertion order.
- DFS uses an explicit stack, so long roads cannot overflow the call stack. The application
  limits it to 100,000 expansions and reports when the limit is reached.

### 4.2 Properties

| Algorithm | Complete                             | Optimal                                  | Notes                                         |
| --------- | ------------------------------------ | ---------------------------------------- | --------------------------------------------- |
| BFS       | yes (finite graph)                   | only for the **number of road segments** | ignores length and traffic                    |
| DFS       | yes without the limit; no with it    | no                                       | can return extremely long paths               |
| UCS       | yes                                  | yes, for non-negative costs              | Dijkstra's algorithm stopped at the goal      |
| Greedy    | yes (finite graph with a closed set) | no                                       | follows h alone, ignoring cost so far         |
| A*        | yes                                  | yes, since h is consistent               | expands no node with f above the optimal cost |

### 4.3 Time and space complexity

_V_ is the number of nodes, _E_ the number of edges. These are worst cases for **this
implementation**. Each search also allocates two arrays of size _V_.

| Algorithm | Time             | Space | Why                                                         |
| --------- | ---------------- | ----- | ----------------------------------------------------------- |
| BFS       | O(V + E)         | O(V)  | each node enters the queue once; each edge is examined once |
| DFS       | O(V + E)         | O(E)  | a node can be on the stack once per incoming edge           |
| UCS       | O((V + E) log E) | O(E)  | up to one heap entry per edge, each O(log E)                |
| Greedy    | O(E + V log V)   | O(V)  | at most one heap entry per node                             |
| A*        | O((V + E) log E) | O(E)  | as UCS; evaluating h costs O(1) per heap insertion          |

For a road network _E_ = Θ(V) (here about 2.8 V), and log E = Θ(log V), so UCS and A* are
O(V log V).

In textbook terms, with branching factor _b_ and solution depth _d_, tree-search BFS needs
O(b^d) time and space. That bound describes trees; on a finite graph with a closed set, no
algorithm expands more than _V_ nodes. A heuristic improves the number of nodes A* actually
expands, not its worst-case bound.

## 5. Traffic model

No live traffic feed is used. Congestion is **simulated** behind a `TrafficProvider`
interface, which a real data source could implement.

For each road and departure time:

```
slowdown = 1 + (profile − 1) × hotspot × jitter + surge
level    = the congestion level whose multiplier is nearest to slowdown
```

| Level      | free | light | moderate | heavy | standstill |
| ---------- | ---: | ----: | -------: | ----: | ---------: |
| Multiplier |  1.0 |   1.3 |      1.8 |   2.6 |        4.0 |

- **Profile:** a multiplier per road type and hour of day (Karachi time), peaking at 08:00 and
  18:00. Arterial roads suffer most: a primary road peaks at 2.6, a residential street at 1.3.
- **Hotspot:** up to 1.6 for motorway, trunk, primary and secondary roads near Saddar, fading
  to 1.0 at 5 km.
- **Jitter:** ±20%, and an extra **surge** on about 2% of roads. Both come from a hash of the
  seed, the road and the 15-minute time slot, so they are random-looking but repeatable.
- No term can reduce the slowdown below 1.0, which preserves consistency (section 2.5).

**Which data applies.** A departure within 15 minutes of now uses _live_ traffic, recomputed on
a schedule (and on demand if the server has been asleep). Any other departure uses a forecast
for that time.

**Incidents** apply between their start and end times. A closure removes the road. An accident
multiplies travel time by 2.0 and roadworks by 1.5; several slowdowns on one road do not stack.

**Scenarios.** An administrator can force _rush hour_, _major event_ (congestion around a
venue near the National Stadium) or _night_ on live traffic for up to four hours.

**A consequence of rounding.** At peak hours even residential streets reach the point where
they round up to _light_, so every road is at least lightly congested.

## 6. System overview

| Part                    | Role                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------ |
| `packages/routing-core` | graph, cost, heuristic, heap and algorithms; pure TypeScript with no input or output |
| `apps/api`              | Express REST API: graph cache, traffic, incidents, accounts, history, administration |
| `apps/web`              | Next.js and Leaflet: map, comparison, animation, problem formulation, dashboard      |
| PostgreSQL              | road graph, traffic, incidents, accounts, queries and results                        |

Keeping the algorithms free of input and output means they can be tested exhaustively on
hand-made and random graphs, and the same code runs in the API, the experiment below and the
demonstration on the landing page. The architecture diagram is in the project README.

**Testing.** Unit tests cover the algorithms (more than 90% coverage is enforced), including
graphs where greedy and depth-first search are provably not optimal. API tests check routing,
traffic, access control and rate limits; database tests run the real SQL; browser tests run the
main user journeys.

## 7. Experiments

### 7.1 Method

All five algorithms solve the same 20 queries under identical conditions in three settings:
fastest route at 08:30 (rush hour), fastest route at 03:00, and shortest route by distance. A*
and UCS must agree on every cost, or the experiment stops with an error. "Cost / optimal" is an
algorithm's path cost divided by UCS's; 1.00 is optimal. Costs and node counts are
deterministic; runtimes vary between runs.

Reproduce with `npm run experiment` (needs the imported road graph).

### 7.2 Results

<!-- experiment:start -->

_Generated by `npm run experiment` on 2026-12-01. Graph: 68,177 nodes, 191,124 directed edges. Machine: Intel(R) Core(TM) i7-6600U CPU @ 2.60GHz, Node v24.16.0. Each runtime is the median of 5 runs. Query seed 2026, traffic seed 1, DFS limit 100,000 expansions, no incidents._

#### The queries

Random pairs of intersections 3 to 15 km apart in a straight line.

| Query | Start (lat, lng) | Destination (lat, lng) | Straight line (km) |
|---|---|---|---:|
| 1 | 24.8848, 67.0668 | 24.9526, 67.0058 | 9.7 |
| 2 | 24.8335, 67.1041 | 24.9503, 67.1300 | 13.2 |
| 3 | 24.9143, 66.9738 | 24.8581, 67.0298 | 8.4 |
| 4 | 24.8614, 67.1485 | 24.8166, 67.0796 | 8.5 |
| 5 | 24.9614, 66.9875 | 24.9014, 67.0390 | 8.5 |
| 6 | 24.9421, 67.0990 | 24.8659, 66.9894 | 13.9 |
| 7 | 24.8502, 66.9980 | 24.9219, 67.0708 | 10.8 |
| 8 | 24.8347, 67.1216 | 24.7803, 67.0849 | 7.1 |
| 9 | 24.9538, 67.1284 | 24.9441, 67.0566 | 7.3 |
| 10 | 24.9550, 67.0231 | 24.9607, 66.9796 | 4.4 |
| 11 | 24.9589, 67.0359 | 24.9568, 67.1059 | 7.1 |
| 12 | 24.8101, 67.1414 | 24.8657, 67.0066 | 14.9 |
| 13 | 24.8649, 67.0051 | 24.9148, 67.1049 | 11.5 |
| 14 | 24.8604, 67.0858 | 24.9114, 67.0869 | 5.7 |
| 15 | 24.9084, 67.0293 | 24.9622, 67.0909 | 8.6 |
| 16 | 24.7933, 67.0644 | 24.8111, 67.1462 | 8.5 |
| 17 | 24.7866, 67.0609 | 24.8861, 66.9943 | 12.9 |
| 18 | 24.8222, 67.0068 | 24.8204, 67.1158 | 11.0 |
| 19 | 24.9239, 66.9958 | 24.8970, 67.0223 | 4.0 |
| 20 | 24.9122, 67.0537 | 24.9519, 67.0232 | 5.4 |

#### Fastest route at 08:30

| Algorithm | Optimal | Median cost / optimal | Worst cost / optimal | Mean nodes expanded | Mean largest frontier | Mean runtime (ms) |
|---|---:|---:|---:|---:|---:|---:|
| BFS | 0 / 20 | 1.21 | 1.61 | 28,090 | 866 | 38.7 |
| DFS | 0 / 20 | 45.67 | 115.21 | 34,644 | 3,449 | 32.6 |
| UCS | 20 / 20 | 1.00 | 1.00 | 27,808 | 437 | 44.6 |
| Greedy | 0 / 20 | 1.46 | 1.87 | 486 | 155 | 0.7 |
| A* | 20 / 20 | 1.00 | 1.00 | 20,907 | 396 | 40.6 |

In total A* expanded 418,132 nodes and UCS 556,158: A* needed 75% as many.

#### Fastest route at 03:00

| Algorithm | Optimal | Median cost / optimal | Worst cost / optimal | Mean nodes expanded | Mean largest frontier | Mean runtime (ms) |
|---|---:|---:|---:|---:|---:|---:|
| BFS | 0 / 20 | 1.37 | 1.90 | 28,090 | 866 | 29.3 |
| DFS | 0 / 20 | 64.61 | 169.14 | 34,644 | 3,449 | 24.0 |
| UCS | 20 / 20 | 1.00 | 1.00 | 28,901 | 640 | 41.7 |
| Greedy | 0 / 20 | 1.81 | 2.45 | 486 | 155 | 0.6 |
| A* | 20 / 20 | 1.00 | 1.00 | 14,459 | 514 | 25.0 |

In total A* expanded 289,183 nodes and UCS 578,015: A* needed 50% as many.

#### Shortest route (distance)

| Algorithm | Optimal | Median cost / optimal | Worst cost / optimal | Mean nodes expanded | Mean largest frontier | Mean runtime (ms) |
|---|---:|---:|---:|---:|---:|---:|
| BFS | 0 / 20 | 1.22 | 1.71 | 28,090 | 866 | 37.5 |
| DFS | 0 / 20 | 39.50 | 114.29 | 34,644 | 3,449 | 32.8 |
| UCS | 20 / 20 | 1.00 | 1.00 | 29,151 | 372 | 45.9 |
| Greedy | 0 / 20 | 1.36 | 1.86 | 486 | 155 | 0.6 |
| A* | 20 / 20 | 1.00 | 1.00 | 6,104 | 330 | 12.0 |

In total A* expanded 122,082 nodes and UCS 583,016: A* needed 21% as many.

#### Effect of rush hour

For 19 of 20 queries the best route at 08:30 differs from the best route at 03:00.
The best route takes a median of 2.24 times as long at 08:30.

#### Per query: fastest route at 08:30, travel time in minutes

| Query | BFS | DFS | UCS | Greedy | A* |
|---|---:|---:|---:|---:|---:|
| 1 | 38.8 | 1610.7 | **37.0** | 49.4 | **37.0** |
| 2 | 65.8 | 1275.0 | **49.0** | 73.8 | **49.0** |
| 3 | 33.8 | 1940.7 | **28.7** | 50.6 | **28.7** |
| 4 | 35.1 | 165.7 | **30.8** | 38.7 | **30.8** |
| 5 | 32.1 | 1173.6 | **27.8** | 38.0 | **27.8** |
| 6 | 27.2 | 2110.3 | **26.4** | 43.9 | **26.4** |
| 7 | 42.1 | 881.8 | **28.2** | 36.7 | **28.2** |
| 8 | 40.3 | 2256.2 | **29.7** | 37.9 | **29.7** |
| 9 | 36.9 | 920.7 | **22.9** | 39.4 | **22.9** |
| 10 | 19.2 | 1257.0 | **15.4** | 19.7 | **15.4** |
| 11 | 47.1 | 912.3 | **38.4** | 64.1 | **38.4** |
| 12 | 57.2 | 2325.7 | **47.9** | 67.4 | **47.9** |
| 13 | 38.3 | 1456.4 | **30.5** | 57.0 | **30.5** |
| 14 | 25.8 | 496.4 | **20.4** | 31.4 | **20.4** |
| 15 | 27.8 | 151.2 | **25.1** | 43.5 | **25.1** |
| 16 | 39.2 | 2036.9 | **36.2** | 45.7 | **36.2** |
| 17 | 60.1 | 1555.3 | **42.6** | 71.8 | **42.6** |
| 18 | 37.5 | 1932.8 | **36.5** | 51.5 | **36.5** |
| 19 | 25.8 | 1231.7 | **16.7** | 25.7 | **16.7** |
| 20 | 22.9 | 2352.0 | **20.4** | 22.9 | **20.4** |

Bold marks an optimal result.

#### Per query: fastest route at 08:30, nodes expanded

| Query | BFS | DFS | UCS | Greedy | A* |
|---|---:|---:|---:|---:|---:|
| 1 | 61,758 | 60,909 | 56,901 | 318 | 43,379 |
| 2 | 51,045 | 11,573 | 53,157 | 1,971 | 45,991 |
| 3 | 36,479 | 22,639 | 28,464 | 232 | 24,346 |
| 4 | 8,379 | 907 | 11,835 | 198 | 9,877 |
| 5 | 13,141 | 56,413 | 19,618 | 209 | 18,211 |
| 6 | 14,634 | 23,978 | 27,508 | 271 | 18,886 |
| 7 | 23,670 | 5,750 | 28,201 | 152 | 19,794 |
| 8 | 10,116 | 42,283 | 20,361 | 542 | 15,463 |
| 9 | 32,632 | 65,111 | 12,515 | 282 | 9,792 |
| 10 | 23,700 | 57,496 | 10,484 | 154 | 8,013 |
| 11 | 44,131 | 63,886 | 42,323 | 2,401 | 32,241 |
| 12 | 27,054 | 39,228 | 29,237 | 238 | 25,244 |
| 13 | 24,272 | 59,852 | 40,355 | 295 | 26,982 |
| 14 | 10,874 | 3,051 | 13,443 | 134 | 8,866 |
| 15 | 24,603 | 856 | 38,818 | 245 | 21,755 |
| 16 | 34,390 | 19,283 | 27,004 | 1,005 | 19,064 |
| 17 | 28,338 | 50,158 | 34,060 | 513 | 26,800 |
| 18 | 43,756 | 21,054 | 24,083 | 315 | 19,607 |
| 19 | 10,566 | 51,242 | 15,590 | 149 | 11,083 |
| 20 | 38,256 | 37,219 | 22,201 | 101 | 12,738 |

#### Per query: fastest route at 08:30, runtime in milliseconds

| Query | BFS | DFS | UCS | Greedy | A* |
|---|---:|---:|---:|---:|---:|
| 1 | 95.7 | 54.2 | 97.5 | 0.5 | 93.1 |
| 2 | 65.4 | 11.4 | 84.3 | 3.2 | 93.2 |
| 3 | 51.4 | 21.7 | 39.2 | 0.6 | 43.0 |
| 4 | 8.5 | 1.2 | 14.4 | 0.4 | 17.1 |
| 5 | 13.6 | 56.9 | 32.2 | 0.3 | 30.2 |
| 6 | 17.0 | 23.8 | 43.8 | 0.5 | 37.4 |
| 7 | 29.1 | 6.4 | 44.5 | 0.2 | 34.1 |
| 8 | 10.7 | 40.6 | 41.8 | 1.2 | 30.2 |
| 9 | 42.8 | 56.8 | 17.2 | 0.4 | 23.3 |
| 10 | 28.5 | 50.7 | 14.0 | 0.2 | 12.9 |
| 11 | 60.4 | 56.9 | 79.5 | 2.8 | 62.9 |
| 12 | 32.1 | 36.6 | 42.0 | 0.3 | 45.8 |
| 13 | 33.9 | 53.4 | 67.1 | 0.4 | 54.2 |
| 14 | 26.2 | 3.0 | 20.4 | 0.2 | 15.3 |
| 15 | 30.8 | 0.6 | 67.6 | 0.3 | 46.8 |
| 16 | 44.1 | 18.2 | 41.4 | 1.2 | 45.5 |
| 17 | 49.1 | 45.5 | 51.9 | 0.6 | 50.7 |
| 18 | 61.5 | 20.7 | 34.7 | 0.3 | 34.9 |
| 19 | 11.5 | 57.9 | 20.7 | 0.2 | 17.7 |
| 20 | 62.6 | 36.3 | 38.4 | 0.2 | 23.9 |

#### Per query: shortest route, length in kilometres

| Query | BFS | DFS | UCS | Greedy | A* |
|---|---:|---:|---:|---:|---:|
| 1 | 14.98 | 540.54 | **13.20** | 17.10 | **13.20** |
| 2 | 25.52 | 433.91 | **18.27** | 28.54 | **18.27** |
| 3 | 11.25 | 658.10 | **9.76** | 18.11 | **9.76** |
| 4 | 11.98 | 55.33 | **10.97** | 13.60 | **10.97** |
| 5 | 11.04 | 399.14 | **10.49** | 12.91 | **10.49** |
| 6 | 19.86 | 712.95 | **16.69** | 21.17 | **16.69** |
| 7 | 20.74 | 299.42 | **12.10** | 13.58 | **12.10** |
| 8 | 15.26 | 756.29 | **11.28** | 13.70 | **11.28** |
| 9 | 14.23 | 311.60 | **9.94** | 13.76 | **9.94** |
| 10 | 6.38 | 427.50 | **5.38** | 6.52 | **5.38** |
| 11 | 16.37 | 304.83 | **13.13** | 20.05 | **13.13** |
| 12 | 20.30 | 779.31 | **17.19** | 24.03 | **17.19** |
| 13 | 19.92 | 488.78 | **13.19** | 20.11 | **13.19** |
| 14 | 10.16 | 166.90 | **7.67** | 11.24 | **7.67** |
| 15 | 13.96 | 48.77 | **10.21** | 14.22 | **10.21** |
| 16 | 14.63 | 690.20 | **13.11** | 17.17 | **13.11** |
| 17 | 22.22 | 523.83 | **15.14** | 23.62 | **15.14** |
| 18 | 13.92 | 652.72 | **13.69** | 18.39 | **13.69** |
| 19 | 9.59 | 415.63 | **6.32** | 9.61 | **6.32** |
| 20 | 7.69 | 790.14 | **6.91** | 7.62 | **6.91** |

#### Per query: shortest route, nodes expanded

| Query | BFS | DFS | UCS | Greedy | A* |
|---|---:|---:|---:|---:|---:|
| 1 | 61,758 | 60,909 | 55,359 | 318 | 8,719 |
| 2 | 51,045 | 11,573 | 51,173 | 1,971 | 12,640 |
| 3 | 36,479 | 22,639 | 26,637 | 232 | 4,083 |
| 4 | 8,379 | 907 | 11,700 | 198 | 4,313 |
| 5 | 13,141 | 56,413 | 20,590 | 209 | 9,781 |
| 6 | 14,634 | 23,978 | 51,977 | 271 | 11,181 |
| 7 | 23,670 | 5,750 | 36,276 | 152 | 7,237 |
| 8 | 10,116 | 42,283 | 19,620 | 542 | 6,022 |
| 9 | 32,632 | 65,111 | 13,709 | 282 | 3,633 |
| 10 | 23,700 | 57,496 | 10,638 | 154 | 2,223 |
| 11 | 44,131 | 63,886 | 38,881 | 2,401 | 9,893 |
| 12 | 27,054 | 39,228 | 26,286 | 238 | 7,324 |
| 13 | 24,272 | 59,852 | 47,329 | 295 | 6,465 |
| 14 | 10,874 | 3,051 | 13,904 | 134 | 1,987 |
| 15 | 24,603 | 856 | 42,996 | 245 | 4,917 |
| 16 | 34,390 | 19,283 | 26,945 | 1,005 | 5,234 |
| 17 | 28,338 | 50,158 | 31,394 | 513 | 7,927 |
| 18 | 43,756 | 21,054 | 24,949 | 315 | 4,990 |
| 19 | 10,566 | 51,242 | 16,312 | 149 | 2,065 |
| 20 | 38,256 | 37,219 | 16,341 | 101 | 1,448 |

<!-- experiment:end -->

### 7.3 Discussion

_These observations refer to the run of 2026-12-01. If the road data or traffic model changes,
check them against the new tables._

**Optimality matches the theory.** UCS and A* found the best route for all 20 queries in all
three settings. BFS, DFS and greedy search found it for none.

_*A* saves search effort, and how much depends on how well h estimates the true cost._*
Compared with UCS, A* expanded 21% as many nodes in shortest mode, 50% for fastest routes at
night and 75% at rush hour. The closer _h(n)_ is to the true remaining cost _h\*(n)_, the fewer
nodes A* must expand. In distance mode, h is the straight-line distance, which is close to real
road distances. In time mode, h assumes a straight road driven at 100 km/h, while most roads
are much slower, so h is far below the truth. Congestion raises the true cost further without
changing h, so the heuristic is least informative at rush hour.

**Fewer nodes do not always mean less time.** In shortest mode A* was several times faster than
UCS. At rush hour the two had similar mean runtimes, although A* expanded a quarter fewer
nodes: computing a haversine distance uses trigonometry, and that cost per node offsets much of
the saving.

**Greedy search trades quality for speed.** It expanded a mean of about 500 nodes, far fewer
than any other algorithm, and ran in about a millisecond. Its routes cost a median of 1.46
times the optimum at rush hour, 1.81 times at night and 1.36 times by distance. Heading
straight for the goal ignores the cost already paid and which roads are slow.

**BFS minimises the wrong thing.** It returns the route with the fewest segments. One long
slow road counts the same as one short fast one, so its routes cost a median of 1.22 to 1.37
times the optimum, while expanding about as many nodes as UCS.

**DFS is unusable for routing.** It follows one branch as far as possible, so its routes were
typically tens of times longer than the best route, and in the worst case more than a hundred
times longer. It also had the largest frontier.

**Cost-blind searches do not change with the setting.** BFS and DFS expand exactly the same
nodes in all three settings because they never look at costs. Greedy search does too: its two
heuristics differ only by a constant factor, so they rank nodes in the same order.

**Traffic changes the answer.** For 19 of 20 queries the best route at 08:30 differed from the
best route at 03:00, and the best trip took a median of 2.24 times as long. A route planner
that ignores departure time would usually choose a different road than the best one.

### 7.4 Threats to validity

The experiment uses one city area, 20 random pairs 3 to 15 km apart, and simulated traffic, so
the traffic results describe the model rather than Karachi's real roads. Runtimes come from
one laptop and a JavaScript engine whose just-in-time compiler and memory manager add noise;
node counts are the more reliable measure of search effort.

## 8. Screenshots

_Replace each placeholder with an image. Suggested images, captured on the real map, are in
`docs/screenshots/`._

> _*[Screenshot 1: Landing page with UCS and A* searching side by side]_*
> Suggested: `screenshots/02-landing-finished.jpg`

> **[Screenshot 2: A route with the traffic overlay and results panel]**
> Suggested: `screenshots/04-map-route.jpg`

> **[Screenshot 3: Comparison table and charts for all five algorithms]**
> Suggested: `screenshots/05-compare.jpg`

> **[Screenshot 4: UCS spreading outward during the search animation]**
> Suggested: `screenshots/07-animation-ucs.jpg`

> _*[Screenshot 5: The A* animation, for contrast with screenshot 4]_*
> Suggested: `screenshots/09-animation-astar.jpg`

> **[Screenshot 6: A reported road closure and the recalculated route]**
> Suggested: `screenshots/12-after-closure.jpg`

> **[Screenshot 7: The Problem Formulation page with a live query]**
> Suggested: `screenshots/15-problem-page.jpg`

> **[Screenshot 8: The admin dashboard]**
> Suggested: `screenshots/21-admin.jpg`

## 9. Limitations

**Modelling**

- Turn restrictions, and barriers such as gates and bollards, are ignored, so a route may
  include a turn that is not allowed.
- Speeds are assumed from the road type. Signal delays and turning time are not modelled.
- Traffic is simulated and has not been validated against real measurements. Rush-hour delays
  are large, and rounding makes every road at least lightly congested at peak.
- Conditions are fixed at departure. A closure starting during the trip is not considered.
- Closing "both directions" does not close the other carriageway of a divided road, which is a
  separate one-way road in the data.
- The map is a rectangle: routes cannot leave it, even if a better road lies outside.

**System**

- Searches run on the server's main thread, so a heavy comparison delays other requests.
- Rate limits, caches and live traffic are held in memory, so the API runs as one instance.
- The road graph needs several hundred megabytes of memory, and saved search traces are large.
- There is no email verification or password reset, and logging out does not revoke a token
  that has already been copied.
- Browser tests run in Chromium only; no screen-reader or formal accessibility audit was done.

## 10. Future work

- **Better heuristics.** Landmark heuristics (ALT) or contraction hierarchies would be far
  better informed than straight-line distance, especially in time mode.
- **Bidirectional A***, searching from both ends.
- **Time-dependent search**, where an edge's cost depends on when the vehicle reaches it.
- **Turn costs and restrictions**, by searching over (node, incoming edge) states. This changes
  the state space in the problem formulation.
- **Real traffic data** through the existing provider interface.
- Running searches in worker threads, and storing traces more compactly.
- Alternative routes, and turn-by-turn directions.

## 11. Conclusion

Formulating route finding as a search problem made it possible to compare five algorithms fairly
on a real road network of about 68,000 intersections. Uniform-cost search and A* always returned
the best route, and A* did so with less search because its heuristic, proved admissible and
consistent, points it towards the goal. The size of that advantage depended directly on how
closely the heuristic estimated the true cost: large for distance, smaller for travel time, and
smallest in heavy traffic. The uninformed baselines and greedy search show what is lost when an
algorithm ignores cost, or looks only ahead.

## References

- S. Russell and P. Norvig, _Artificial Intelligence: A Modern Approach_, 4th edition, Pearson,
  2020, chapter 3.
- P. E. Hart, N. J. Nilsson and B. Raphael, "A Formal Basis for the Heuristic Determination of
  Minimum Cost Paths", _IEEE Transactions on Systems Science and Cybernetics_, 4(2), 1968.
- E. W. Dijkstra, "A note on two problems in connexion with graphs", _Numerische Mathematik_,
  1, 1959.
- R. Tarjan, "Depth-first search and linear graph algorithms", _SIAM Journal on Computing_,
  1(2), 1972.
- Map data © OpenStreetMap contributors, <https://www.openstreetmap.org/copyright>.

_Check each reference against your course's citation style before submitting._
