/**
 * Agglomerative clustering of speaker embeddings (pure, worker-safe).
 *
 * Average linkage on cosine distance, computed with the nearest-neighbour-chain algorithm
 * (O(n²) time and memory), then cut either at a distance threshold or at a fixed speaker count.
 * Tiny clusters (a cough, a laugh) are folded into the nearest real speaker afterwards.
 */

export function l2normalize(v: ArrayLike<number>): Float32Array {
  let s = 0
  for (let i = 0; i < v.length; i++) s += v[i] * v[i]
  const k = s > 0 ? 1 / Math.sqrt(s) : 0
  const out = new Float32Array(v.length)
  for (let i = 0; i < v.length; i++) out[i] = v[i] * k
  return out
}

/** 1 - cosine similarity of two L2-normalised vectors (0 = same direction, 2 = opposite). */
export function cosineDistance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let d = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) d += a[i] * b[i]
  return 1 - d
}

export interface ClusterOptions {
  /** Merge clusters closer than this average cosine distance (default 0.5). */
  threshold?: number
  /** Exact number of speakers (overrides `threshold`). */
  numSpeakers?: number
  /** Never return more speakers than this (default 8). */
  maxSpeakers?: number
  /** Weight of each embedding (e.g. seconds of speech it covers). Default 1 each. */
  weights?: readonly number[]
  /** Clusters holding less than this share of the total weight are folded into the nearest one (default 0.04). */
  minShare?: number
}

interface Merge {
  a: number
  b: number
  d: number
}

/** Average-linkage merges for normalised vectors, via the nearest-neighbour chain. */
function linkage(vecs: readonly Float32Array[], weights: readonly number[]): Merge[] {
  const n = vecs.length
  const D = new Float32Array(n * n)
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const d = cosineDistance(vecs[i], vecs[j])
      D[i * n + j] = d
      D[j * n + i] = d
    }
  const size = Float64Array.from(weights)
  const active = new Uint8Array(n).fill(1)
  let remaining = n
  const merges: Merge[] = []
  const chain: number[] = []
  while (remaining > 1) {
    if (!chain.length) {
      let first = 0
      while (!active[first]) first++
      chain.push(first)
    }
    const a = chain[chain.length - 1]
    const prev = chain.length > 1 ? chain[chain.length - 2] : -1
    let b = -1
    let best = Infinity
    for (let j = 0; j < n; j++) {
      if (j === a || !active[j]) continue
      const d = D[a * n + j]
      // Prefer the previous chain element on ties, which guarantees termination.
      if (d < best || (d === best && j === prev)) {
        best = d
        b = j
      }
    }
    if (b === prev) {
      chain.pop()
      chain.pop()
      // Merge a into b (Lance-Williams update for average linkage).
      const wa = size[a]
      const wb = size[b]
      for (let k = 0; k < n; k++) {
        if (!active[k] || k === a || k === b) continue
        const d = (wa * D[a * n + k] + wb * D[b * n + k]) / (wa + wb)
        D[b * n + k] = d
        D[k * n + b] = d
      }
      size[b] = wa + wb
      active[a] = 0
      remaining--
      merges.push({ a, b, d: best })
    } else chain.push(b)
  }
  return merges.sort((x, y) => x.d - y.d)
}

/** Cut a sorted merge list so that `k` clusters remain. */
function cutAt(n: number, merges: readonly Merge[], k: number): number[] {
  const parent = Array.from({ length: n }, (_, i) => i)
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]]
      x = parent[x]
    }
    return x
  }
  let clusters = n
  for (const m of merges) {
    if (clusters <= k) break
    const ra = find(m.a)
    const rb = find(m.b)
    if (ra === rb) continue
    parent[ra] = rb
    clusters--
  }
  return Array.from({ length: n }, (_, i) => find(i))
}

/**
 * Mean silhouette (cosine distance) of a labelling, on at most `maxPoints` evenly spaced points.
 * 1 = tight, well separated clusters; ~0 = no structure.
 */
export function silhouette(vecs: readonly Float32Array[], labels: readonly number[], maxPoints = 800): number {
  const n = vecs.length
  const stride = Math.max(1, Math.ceil(n / maxPoints))
  const idx: number[] = []
  for (let i = 0; i < n; i += stride) idx.push(i)
  const ks = [...new Set(idx.map((i) => labels[i]))]
  if (ks.length < 2) return 0
  let total = 0
  for (const i of idx) {
    const sum = new Map<number, { s: number; c: number }>()
    for (const j of idx) {
      if (i === j) continue
      const e = sum.get(labels[j]) ?? { s: 0, c: 0 }
      e.s += cosineDistance(vecs[i], vecs[j])
      e.c++
      sum.set(labels[j], e)
    }
    const own = sum.get(labels[i])
    if (!own?.c) continue
    const a = own.s / own.c
    let b = Infinity
    for (const [k, e] of sum) if (k !== labels[i] && e.c) b = Math.min(b, e.s / e.c)
    if (!Number.isFinite(b)) continue
    total += (b - a) / Math.max(a, b, 1e-9)
  }
  return total / idx.length
}

/**
 * Pick the speaker count automatically: cluster once, try every count from 2 to `maxSpeakers`
 * and keep the best silhouette. Below `minSilhouette` everything is one speaker.
 */
export function autoCluster(embeddings: readonly ArrayLike<number>[], opts: { maxSpeakers?: number; minSilhouette?: number; weights?: readonly number[] } = {}): { labels: number[]; score: number } {
  const n = embeddings.length
  if (n < 3) return { labels: new Array<number>(n).fill(0), score: 0 }
  const vecs = embeddings.map(l2normalize)
  const weights = opts.weights?.length === n ? opts.weights.map((w) => Math.max(1e-3, w)) : new Array<number>(n).fill(1)
  const merges = linkage(vecs, weights)
  const maxK = Math.min(n - 1, Math.max(2, opts.maxSpeakers ?? 6))
  let best = { labels: new Array<number>(n).fill(0), score: 0 }
  for (let k = 2; k <= maxK; k++) {
    // Tiny clusters are noise: fold them and score what is left.
    const labels = relabel(foldSmall(vecs, cutAt(n, merges, k), weights, 0.04))
    if (new Set(labels).size < k) continue
    const score = silhouette(vecs, labels)
    if (score > best.score + 0.01) best = { labels, score }
  }
  if (best.score < (opts.minSilhouette ?? 0.2)) return { labels: new Array<number>(n).fill(0), score: best.score }
  return best
}

/**
 * Cluster embeddings into speakers. Returns one label per embedding, numbered 0..k-1 in order of
 * first appearance (so "Speaker 1" is whoever talks first).
 */
export function clusterEmbeddings(embeddings: readonly ArrayLike<number>[], opts: ClusterOptions = {}): number[] {
  const n = embeddings.length
  if (!n) return []
  if (n === 1) return [0]
  const vecs = embeddings.map(l2normalize)
  const weights = opts.weights?.length === n ? opts.weights.map((w) => Math.max(1e-3, w)) : new Array<number>(n).fill(1)
  const merges = linkage(vecs, weights)
  const maxK = Math.max(1, opts.maxSpeakers ?? 8)
  const threshold = opts.threshold ?? 0.5
  const target = opts.numSpeakers && opts.numSpeakers > 0 ? Math.min(n, Math.round(opts.numSpeakers)) : null

  // Replay merges (sorted by distance) with union-find until the stop rule fires.
  const parent = Array.from({ length: n }, (_, i) => i)
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]]
      x = parent[x]
    }
    return x
  }
  let clusters = n
  for (const m of merges) {
    if (target != null ? clusters <= target : m.d > threshold && clusters <= maxK) break
    const ra = find(m.a)
    const rb = find(m.b)
    if (ra === rb) continue
    parent[ra] = rb
    clusters--
  }

  let raw = vecs.map((_, i) => find(i))
  // Fold tiny clusters into their nearest neighbour (by centroid), unless a count was asked for.
  if (target == null) raw = foldSmall(vecs, raw, weights, opts.minShare ?? 0.04)
  return relabel(raw)
}

function centroids(vecs: readonly Float32Array[], labels: readonly number[], weights: readonly number[]): Map<number, { c: Float32Array; w: number }> {
  const dim = vecs[0].length
  const out = new Map<number, { c: Float32Array; w: number }>()
  labels.forEach((l, i) => {
    let e = out.get(l)
    if (!e) out.set(l, (e = { c: new Float32Array(dim), w: 0 }))
    for (let k = 0; k < dim; k++) e.c[k] += vecs[i][k] * weights[i]
    e.w += weights[i]
  })
  for (const e of out.values()) e.c = l2normalize(e.c)
  return out
}

function foldSmall(vecs: readonly Float32Array[], labels: number[], weights: readonly number[], minShare: number): number[] {
  const cs = centroids(vecs, labels, weights)
  const total = [...cs.values()].reduce((s, e) => s + e.w, 0)
  const big = [...cs.entries()].filter(([, e]) => e.w / total >= minShare).map(([l]) => l)
  if (!big.length || big.length === cs.size) return labels
  return labels.map((l, i) => {
    if (big.includes(l)) return l
    let best = big[0]
    let bd = Infinity
    for (const b of big) {
      const d = cosineDistance(vecs[i], cs.get(b)!.c)
      if (d < bd) {
        bd = d
        best = b
      }
    }
    return best
  })
}

/** Renumber labels 0..k-1 by first appearance. */
export function relabel(labels: readonly number[]): number[] {
  const map = new Map<number, number>()
  return labels.map((l) => {
    if (l < 0) return l
    let v = map.get(l)
    if (v === undefined) map.set(l, (v = map.size))
    return v
  })
}
