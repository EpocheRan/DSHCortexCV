import {
  isEphemeralNode,
  type GraphEdge,
  type GraphNode,
  type SectorCluster,
} from '../contracts/graph.schema.js';

export const WAFER_BANK_CAPACITY = 64;

export function getClusterBridgePartners(
  clusterId: string,
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
): Set<string> {
  const nodeCluster = new Map<string, string>(nodes.map((n) => [n.id, n.cluster]));
  const partners = new Set<string>();
  for (const e of edges) {
    if (!e.cross) continue;
    const fromCl = nodeCluster.get(e.from);
    const toCl = nodeCluster.get(e.to);
    if (fromCl === clusterId && toCl && toCl !== clusterId) {
      partners.add(toCl);
    } else if (toCl === clusterId && fromCl && fromCl !== clusterId) {
      partners.add(fromCl);
    }
  }
  return partners;
}

export function clusterHasBridge(
  clusterId: string,
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
): boolean {
  return getClusterBridgePartners(clusterId, nodes, edges).size > 0;
}

export interface WaferSlotDescriptor {
  readonly slotIndex: number;
  readonly row: number;
  readonly col: number;
  readonly cluster: SectorCluster | null;
  readonly isCurrent: boolean;
  readonly isBridgePartner: boolean;
  readonly hasBridge: boolean;
  readonly hasPending: boolean;
}

export interface WaferBankView {
  readonly bankIndex: number;
  readonly bankOffset: number;
  readonly slots: readonly WaferSlotDescriptor[];
}

export function buildWaferBank(
  clusters: readonly SectorCluster[],
  activeClusterId: string,
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
): WaferBankView {
  const sorted = [...clusters].sort((a, b) => a.idx - b.idx);
  const curIdx = sorted.findIndex((c) => c.id === activeClusterId);
  const bankIndex = Math.floor(Math.max(0, curIdx) / WAFER_BANK_CAPACITY);
  const bankOffset = bankIndex * WAFER_BANK_CAPACITY;
  const partners = getClusterBridgePartners(activeClusterId, nodes, edges);

  const slots: WaferSlotDescriptor[] = [];
  for (let slot = 0; slot < WAFER_BANK_CAPACITY; slot++) {
    const row = Math.floor(slot / 8);
    const col = slot % 8;
    const cl = sorted[bankOffset + slot] ?? null;
    if (!cl) {
      slots.push({
        slotIndex: slot,
        row,
        col,
        cluster: null,
        isCurrent: false,
        isBridgePartner: false,
        hasBridge: false,
        hasPending: false,
      });
      continue;
    }
    const cNodes = nodes.filter((n) => n.cluster === cl.id);
    slots.push({
      slotIndex: slot,
      row,
      col,
      cluster: cl,
      isCurrent: cl.id === activeClusterId,
      isBridgePartner: partners.has(cl.id),
      hasBridge: clusterHasBridge(cl.id, nodes, edges),
      hasPending: cNodes.some((n) => isEphemeralNode(n, nodes)),
    });
  }

  return { bankIndex, bankOffset, slots };
}
