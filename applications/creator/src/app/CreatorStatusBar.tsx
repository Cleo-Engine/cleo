import { useSyncExternalStore } from 'react';
import { StatusBar, StatusItem } from '@cleo/app-kit/ui/StatusBar';
import { cn } from '@cleo/app-kit/ui/cn';
import { CheckCircleIcon } from '@cleo/app-kit/ui/icons';
import ProblemsStatus from '@cleo/app-kit/feedback/ProblemsStatus';
import TasksStatus from '@cleo/app-kit/feedback/TasksStatus';
import NoticesStatus from '@cleo/app-kit/feedback/NoticesStatus';
import { creatorMenu } from './menuStore';

// The Creator's bottom bar, on every page (Home included): the console's errors and warnings, the open asset's state,
// the work in the progress popup (its minimized cards come back from here) and the notices raised lately. The same bar
// as Studio's (app-kit StatusBar), with the Creator's own item.

export interface AssetStatusInput {
  /** A project is shown (a saved asset or a tab's draft); false on Scratch. */
  active: boolean;
  /** It is a saved asset, which linked Studio projects receive. */
  shared: boolean;
  /** The mode bakes by hand, and the asset has edits its last bake does not have. */
  unbaked: boolean;
}

export interface AssetStatusLabel {
  text: string;
  title: string;
  tone: 'draft' | 'unbaked' | 'saved';
}

/** What the open asset's item says: a draft, unbaked edits, or saved; nothing on Scratch. */
export function assetStatusLabel(input: AssetStatusInput): AssetStatusLabel | null {
  if (!input.active) return null;
  if (!input.shared) {
    return { text: 'Draft', tone: 'draft',
      title: 'Not saved as an asset yet: no Studio project sees it. File ▸ Save as Asset names it, and the linked Studio projects then receive it.' };
  }
  if (input.unbaked) {
    return { text: 'Unbaked', tone: 'unbaked',
      title: 'Edited since its last bake: the edits are kept, and Bake sends them to the linked Studio projects.' };
  }
  return { text: 'Saved', tone: 'saved', title: 'Saved in the library: the linked Studio projects receive it.' };
}

const TONE_TEXT: Record<AssetStatusLabel['tone'], string> = {
  draft: 'text-muted',
  unbaked: 'text-warning',
  saved: 'text-success-fg',
};

function AssetStatus() {
  const source = useSyncExternalStore(creatorMenu.subscribe, creatorMenu.getSnapshot);
  const asset = source?.asset;
  const label = asset ? assetStatusLabel({ active: !!asset.active, shared: asset.shared, unbaked: asset.manualBake && asset.unbaked }) : null;
  if (!label) return null;
  const name = asset?.active?.name;
  return (
    <StatusItem title={name ? `${name}: ${label.title}` : label.title} className={TONE_TEXT[label.tone]}
      icon={label.tone === 'saved' ? <CheckCircleIcon /> : <span className={cn('w-1.5 h-1.5 rounded-full', label.tone === 'unbaked' ? 'bg-warning' : 'bg-dim')} />}>
      {label.text}
    </StatusItem>
  );
}

export default function CreatorStatusBar() {
  const source = useSyncExternalStore(creatorMenu.subscribe, creatorMenu.getSnapshot);
  const showPanel = source?.showPanel;
  return (
    <StatusBar
      left={<ProblemsStatus onOpen={showPanel ? () => showPanel('console') : undefined} />}
      right={<>
        <AssetStatus />
        <TasksStatus />
        <NoticesStatus />
      </>}
    />
  );
}
