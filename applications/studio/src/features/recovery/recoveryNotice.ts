import { choiceDialog, confirmDialog } from '@cleo/app-kit/feedback/dialogStore';
import { showToast } from '@cleo/app-kit/feedback/toastStore';
import { KIND_LABEL, type TabKind } from '../engineContextTypes';

// The notice that unsaved work came back (features/recovery): which tabs, and a way to throw it all away.

export interface RecoveredItem {
  title: string;
  kind: TabKind;
  /** When the copy was taken (epoch ms). */
  capturedAt: number;
  /** The stored document was saved elsewhere after this copy's editing began. */
  conflict: boolean;
}

/** "Main, Rock and 3 more". */
export function recoveredList(titles: readonly string[]): string {
  if (titles.length <= 3) return titles.length > 1 ? `${titles.slice(0, -1).join(', ')} and ${titles[titles.length - 1]}` : titles[0] ?? '';
  return `${titles.slice(0, 3).join(', ')} and ${titles.length - 3} more`;
}

function describe(item: RecoveredItem): string {
  const at = new Date(item.capturedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const kind = item.kind === 'scene' ? 'Scene' : KIND_LABEL[item.kind];
  const note = item.conflict ? ' — also saved elsewhere since; saving replaces that version' : '';
  return `${item.title} (${kind}), as it was at ${at}${note}`;
}

/** Say what came back. `discardAll` puts every recovered tab back as saved. */
export function showRecoveryNotice(items: readonly RecoveredItem[], discardAll: () => void | Promise<void>): void {
  if (!items.length) return;
  const many = items.length > 1;
  const conflicts = items.filter(i => i.conflict).length;
  const message = `${recoveredList(items.map(i => i.title))} ${many ? 'are' : 'is'} back as ${many ? 'they were' : 'it was'}, `
    + `unsaved.${conflicts ? ' Saved elsewhere since: check before saving.' : ''}`;

  const confirmDiscard = async () => {
    const sure = await confirmDialog({
      title: 'Discard the recovered changes?',
      message: `${many ? 'These tabs go' : 'This tab goes'} back to ${many ? 'their' : 'its'} last save. Edits made since they came back are discarded too.`,
      details: items.map(i => i.title),
      confirmLabel: 'Discard all',
      cancelLabel: 'Keep them',
      tone: 'danger',
    });
    if (sure) await discardAll();
  };

  showToast({
    message,
    title: `Recovered unsaved changes${many ? ` in ${items.length} tabs` : ''}`,
    tone: conflicts ? 'warning' : 'info',
    duration: 0,
    actions: [
      {
        label: 'Show',
        run: () => void choiceDialog({
          title: 'Recovered unsaved changes',
          message: 'Studio closed before these were saved. They are open again, marked unsaved: save them to keep them.',
          details: items.map(describe),
          choices: [{ id: 'discard', label: 'Discard all', tone: 'danger' }, { id: 'keep', label: 'Keep' }],
        }).then(choice => { if (choice === 'discard') void discardAll(); }),
      },
      { label: 'Discard all', run: () => void confirmDiscard() },
    ],
  });
}
