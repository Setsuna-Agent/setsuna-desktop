import type { RuntimeToolDefinition } from '@setsuna-desktop/contracts';
import { designTurnSelection } from '../contracts/document.js';
import { canAccessChatDesign, chatDesignTool, designMentionText, readChatDesignReference,
  type ChatDesignTools, type DesignConversationOwner, type DesignWorkspaceDocument,
  type DesignWorkspaceFiles } from '../contracts/index.js';
import { bundledDesignLibraryDocumentId, findBundledDesignLibrary } from '../contracts/design-library-presets.js';
import { designTaskRecord } from '../contracts/design-task.js';
import type { DesignDocumentService } from './design-document-service.js';
import { ChatDesignAssets } from './chat-design-assets.js';
import type { DesignTasks } from './design-tasks.js';

export function createChatDesignTools(files: Pick<DesignWorkspaceFiles, 'projectDesigns' | 'resolveResourceRoot' | 'list'>, documents: DesignDocumentService,
  tasks: Pick<DesignTasks, 'openChatCanvas' | 'chatCanvasRole' | 'leave'>): ChatDesignTools {
  function definition(canvasOpen: boolean): RuntimeToolDefinition {
    const actions = canvasOpen ? ['finish'] : ['list', 'open'];
    return { name: chatDesignTool, description: canvasOpen ? 'Finish editing the bound canvas.' :
      'List drafts linked to this project or open the existing draft the user chose. Pass its complete design or selection mention. Opening a writable canvas enables design_export for editable PPTX slides. Ask the user to create a draft if needed.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['action'], properties: {
        action: { type: 'string', enum: actions },
        reference: { type: 'string', description: 'Complete draft or design-selection://canvas mention. Pass a picked board or layer mention unchanged to start with that selection.' },
      } },
    };
  }
  return { definition, async execute(input, scope, { networkAccess }, signal) {
    const { action, reference } = designTaskRecord(input);
    if (action === 'finish' && tasks.chatCanvasRole(scope.threadId, scope.turnId) === 'owner') {
      await tasks.leave(scope.threadId, scope.turnId);
      return { content: 'Canvas editing finished. The draft remains open.', containsExternalContext: true };
    }
    if (tasks.chatCanvasRole(scope.threadId, scope.turnId)) throw new Error('Use the current design canvas.');
    if (action === 'list') {
      const owners = scope.projectId ? await files.projectDesigns(scope.projectId, signal) : [];
      return { content: JSON.stringify(owners.map((owner) => ({ reference: designMentionText(owner), directory: owner.directory }))), containsExternalContext: true };
    }
    if (action !== 'open') throw new Error('Choose an existing design. Only the user can create a draft.');
    const { owner, selection } = readChatDesignReference(reference);
    const allowed = async (ref: DesignConversationOwner['ref'], id: string, file: DesignWorkspaceDocument) => {
      const association = await file.linkedProject?.(id);
      return canAccessChatDesign(scope, association === undefined ? ref.projectId : association, async () => file.chatOrigin?.(id));
    };
    const authorize = async (id: string, file: DesignWorkspaceDocument) => {
      if (id === owner.documentId && await allowed(owner.ref, id, file)) return;
      throw new Error('This design is unavailable in this conversation.');
    };
    const inspect = (signal: AbortSignal, ids: readonly string[] = []) => documents.withSnapshot(owner.ref, signal, async (snapshot, file) => {
      await authorize(snapshot.document.documentId, file);
      if (ids.some((id) => !Object.hasOwn(snapshot.document.nodes, id))) throw new Error('A referenced design layer is no longer available.');
      return snapshot;
    });
    const { revision, document } = await inspect(signal, selection);
    const targets = designTurnSelection(document, selection);
    const ref = await files.resolveResourceRoot(owner.ref, signal);
    const canvasRequestId = await tasks.openChatCanvas(scope.threadId, { ref, documentId: owner.documentId, selection: [...targets] }, {
      assets: ref.projectId && ref.projectId === scope.projectId ? undefined : new ChatDesignAssets(ref, documents),
      listDocuments: (signal) => files.list(ref, signal, scope),
      async libraryId(path, signal) {
        signal.throwIfAborted();
        const preset = findBundledDesignLibrary(path);
        if (preset) return bundledDesignLibraryDocumentId(preset.id);
        const library = { ...ref, path };
        const id = await documents.withSnapshot(library, signal, async ({ document }, file) =>
          await allowed(library, document.documentId, file) ? document.documentId : undefined).catch(() => undefined);
        signal.throwIfAborted();
        if (!id) throw new Error('This design library is unavailable in this conversation.');
        return id;
      },
      turnId: scope.turnId, authorize, verify: inspect,
    }, signal);
    return { content: JSON.stringify({ reference: designMentionText(owner), revision, selection: targets, next: 'Use design_inspect, design_view and design_edit in the live canvas.' }),
      data: { resultKind: 'design.draft', resultMajor: 1, payload: { ...owner, action, revision, networkAccess, canvasRequestId } }, containsExternalContext: true };
  } };
}
