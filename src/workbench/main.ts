import { assertValidWorkspaceGraph } from '../contracts/graph.schema.js';
import { createSeedWorkspace } from '../core/seed.js';
import { CortexStore } from '../core/store.js';
import { CortexApp } from '../ui/cortex-app.js';

const STORAGE_KEY = 'cortex-cv.workbench.snapshot.v1';

function loadOrCreateStore(): CortexStore {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        graph?: unknown;
        transcripts?: Record<string, import('../contracts/graph.schema.js').SessionTranscript>;
      };
      if (parsed.graph && parsed.transcripts) {
        const graph = assertValidWorkspaceGraph(parsed.graph);
        return new CortexStore(graph, parsed.transcripts);
      }
    }
  } catch {
    // Corrupted local cache falls back cleanly to seed workspace
  }
  const seed = createSeedWorkspace('dsh-cortex-cv');
  return new CortexStore(seed.graph, seed.transcripts);
}

const mountEl = document.getElementById('cortex-workbench-root');
if (mountEl) {
  const store = loadOrCreateStore();
  const app = new CortexApp({
    container: mountEl,
    store,
    mode: 'workbench',
    onPersist: (graph, transcripts) => {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ graph, transcripts }));
      } catch {
        // Ignore storage quota issues in private browsing
      }
    },
  });

  // Expose controlled handle for automated E2E inspection
  (window as unknown as { __CORTEX_APP__?: CortexApp }).__CORTEX_APP__ = app;
}
