import { useSyncExternalStore } from 'react'
import { clearNotices, getNotices, markNoticesRead, subscribeNotices, type Notice, type ToastTone } from './toastStore'
import { Popover } from '../ui/Popover'
import { STATUS_BUTTON_CLASS } from '../ui/StatusBar'
import { BellIcon, CheckCircleIcon, ErrorIcon, InfoIcon, WarningIcon } from '../ui/icons'
import { cn } from '../ui/cn'
import { hintClass, sectionTitleClass, valueClass } from '../ui/typography'

// The bottom bar's Recent notices: a bell with how many notices were raised since the list was last opened, and the
// list itself, newest first. A toast says its piece for a few seconds; this keeps what it said (toastStore's history).

const TONE_ICON: Record<ToastTone, typeof InfoIcon> = {
  info: InfoIcon,
  success: CheckCircleIcon,
  warning: WarningIcon,
  error: ErrorIcon,
}

const TONE_TEXT: Record<ToastTone, string> = {
  info: 'text-primary',
  success: 'text-success-fg',
  warning: 'text-warning',
  error: 'text-danger-fg',
}

/** How long ago `at` was, in a few words: "just now", "4 min ago", "2 h ago". */
export function noticeAge(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 45) return 'just now'
  const min = Math.round(s / 60)
  if (min < 60) return `${min} min ago`
  const h = Math.round(min / 60)
  if (h < 24) return `${h} h ago`
  return `${Math.round(h / 24)} d ago`
}

function NoticeRow({ notice, now }: { notice: Notice; now: number }) {
  const Icon = TONE_ICON[notice.tone]
  return (
    <div className='flex items-start gap-2 px-2 py-1.5 border-b border-border-subtle last:border-b-0'>
      <span className={cn('w-3.5 h-3.5 shrink-0 mt-0.5', TONE_TEXT[notice.tone])}><Icon /></span>
      <div className='min-w-0 flex-1'>
        {notice.title && <div className={cn(sectionTitleClass, 'truncate')}>{notice.title}</div>}
        <div className={cn(valueClass, 'whitespace-pre-line break-words select-text')}>{notice.message}</div>
        <div className={hintClass}>{noticeAge(notice.at, now)}{notice.count > 1 ? ` · ×${notice.count}` : ''}</div>
      </div>
    </div>
  )
}

export default function NoticesStatus() {
  const { notices, unread } = useSyncExternalStore(subscribeNotices, getNotices)
  const title = unread
    ? `${unread} new notice${unread === 1 ? '' : 's'}. Click to read the notices raised lately.`
    : 'The notices raised lately'
  return (
    <Popover side='above' align='right' title={title}
      triggerClassName={cn(STATUS_BUTTON_CLASS, unread && 'text-fg')}
      rootClassName='h-full'
      className='w-[340px] p-0'
      onOpenChange={open => { if (open) markNoticesRead() }}
      trigger={<>
        <span className='w-3 h-3 shrink-0'><BellIcon /></span>
        {unread > 0 && <span className='tabular-nums'>{unread}</span>}
      </>}>
      {() => (
        <div className='text-fg'>
          <div className='flex items-center justify-between px-2 py-1.5 border-b border-border'>
            <span className={sectionTitleClass}>Notices</span>
            {notices.length > 0 && (
              <button type='button' className='text-ui-xs text-muted hover:text-fg' onClick={() => clearNotices()}>Clear</button>
            )}
          </div>
          {notices.length
            ? <div className='max-h-[320px] overflow-y-auto'>{notices.map(n => <NoticeRow key={n.id} notice={n} now={Date.now()} />)}</div>
            : <div className={cn(hintClass, 'px-2 py-3')}>No notices yet.</div>}
        </div>
      )}
    </Popover>
  )
}
