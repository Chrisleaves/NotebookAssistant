import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { APP_DISPLAY_VERSION } from '@/lib/appVersion';
import {
  LAST_SEEN_VERSION_KEY,
  ONBOARDING_COMPLETED_KEY,
  shouldShowOnboardingOnLaunch,
  shouldShowWhatsNewAfterUpdate,
} from '@/lib/releaseNotes';
import { UpdateWhatsNewCard } from '@/components/UpdateWhatsNewCard';
import { ReleaseNotesModal } from '@/components/ReleaseNotesModal';
import { OnboardingGuideModal } from '@/components/OnboardingGuideModal';
import {
  isNotebookEmptyCanvas,
  useWorkbenchStore,
} from '@/stores/useWorkbenchStore';

describe('v0.3.3 Visual Onboarding, Post-Update WhatsNew Card, ReleaseNotesModal & Empty-Tab Persistence', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useWorkbenchStore.getState().resetForNotebook();
    useWorkbenchStore.getState().setCurrentNotebookId(null);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    window.localStorage.clear();
  });

  it('persists empty-canvas state across HomeHub round-trips when user closes the last tab', () => {
    const store = useWorkbenchStore.getState();
    store.setCurrentNotebookId('nb_roundtrip');
    store.openDocumentTab({
      documentId: 'doc_1',
      title: '第1章.pptx',
      zone: 'sources',
      fileExt: '.pptx',
      relPath: 'sources/第1章.pptx',
    });
    expect(isNotebookEmptyCanvas('nb_roundtrip')).toBe(false);

    // User closes the last remaining tab
    useWorkbenchStore.getState().closeTab('doc_1');
    expect(useWorkbenchStore.getState().tabs).toHaveLength(0);
    expect(isNotebookEmptyCanvas('nb_roundtrip')).toBe(true);

    // Returning to HomeHub resets runtime tabs, but empty-canvas memory persists
    useWorkbenchStore.getState().resetForNotebook();
    expect(isNotebookEmptyCanvas('nb_roundtrip')).toBe(true);

    // Re-opening a document clears the empty-canvas flag
    useWorkbenchStore.getState().setCurrentNotebookId('nb_roundtrip');
    useWorkbenchStore.getState().openDocumentTab({
      documentId: 'doc_1',
      title: '第1章.pptx',
      zone: 'sources',
      fileExt: '.pptx',
      relPath: 'sources/第1章.pptx',
    });
    expect(isNotebookEmptyCanvas('nb_roundtrip')).toBe(false);
  });

  it('shows onboarding only on first launch and post-update WhatsNew card only after an actual version upgrade', () => {
    // Brand-new install
    expect(shouldShowOnboardingOnLaunch()).toBe(true);
    expect(shouldShowWhatsNewAfterUpdate('v1.0.0')).toBe(false);

    // Existing user updated from v0.4.1 -> v1.0.0
    window.localStorage.setItem(ONBOARDING_COMPLETED_KEY, 'true');
    window.localStorage.setItem(LAST_SEEN_VERSION_KEY, 'v0.4.1');
    expect(shouldShowOnboardingOnLaunch()).toBe(false);
    expect(shouldShowWhatsNewAfterUpdate('v1.0.0')).toBe(true);

    // Already on v1.0.0 -> silent
    window.localStorage.setItem(LAST_SEEN_VERSION_KEY, 'v1.0.0');
    expect(shouldShowWhatsNewAfterUpdate('v1.0.0')).toBe(false);
  });

  it('retracts bottom-right UpdateWhatsNewCard smoothly on click and opens ReleaseNotesModal on 了解详细', () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    const onOpenDetails = vi.fn();

    render(
      <>
        <UpdateWhatsNewCard
          open={true}
          onDismiss={onDismiss}
          onOpenDetails={onOpenDetails}
        />
        <ReleaseNotesModal open={true} onOpenChange={() => {}} />
      </>
    );

    const card = screen.getByTestId('whats-new-card');
    expect(card).toHaveTextContent(`已更新至 ${APP_DISPLAY_VERSION}`);
    expect(screen.getByTestId('whats-new-detail-btn')).toHaveTextContent('了解详细');
    expect(screen.getByTestId('whats-new-dismiss-btn')).toHaveTextContent('我知道了');

    // Click 了解详细 -> plays retract animation then fires callbacks and marks version seen
    fireEvent.click(screen.getByTestId('whats-new-detail-btn'));
    expect(screen.getByTestId('whats-new-card')).toHaveAttribute('data-phase', 'leaving');
    expect(window.localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe(APP_DISPLAY_VERSION);

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onOpenDetails).toHaveBeenCalledTimes(1);

    // ReleaseNotesModal renders ONLY current release changelog cleanly without older versions or path strings
    const modal = screen.getByTestId('release-notes-modal');
    expect(modal).toHaveTextContent('更新日志');
    expect(modal).toHaveTextContent(APP_DISPLAY_VERSION);
    expect(modal).not.toHaveTextContent('v1.0.0');
    expect(modal).not.toHaveTextContent('v0.4.1');
    expect(modal).not.toHaveTextContent('v0.4.0');
    expect(modal).not.toHaveTextContent('v0.3.3');
    expect(modal.textContent).not.toMatch(/notes\/|sources\/|update\//i);
  });

  it('renders 6 visual screenshot cards in OnboardingGuideModal with directional slide animations and top-right Skip', () => {
    const onOpenChange = vi.fn();
    render(<OnboardingGuideModal open={true} onOpenChange={onOpenChange} />);

    const modal = screen.getByTestId('onboarding-guide-modal');
    expect(modal).toHaveTextContent('1 / 6');
    const slide1 = screen.getByTestId('onboarding-slide-home');
    expect(slide1.querySelector('img')).toHaveAttribute('src', '/onboarding/guide-home.webp');

    // Next -> directional slide-next to split-notes -> ai-config -> ask -> studio-cards -> studio-quiz
    fireEvent.click(screen.getByTestId('onboarding-next-btn'));
    const slide2 = screen.getByTestId('onboarding-slide-split-notes');
    expect(slide2.className).toContain('na-guide-slide-next');
    expect(slide2.querySelector('img')).toHaveAttribute('src', '/onboarding/guide-split-notes.webp');

    fireEvent.click(screen.getByTestId('onboarding-next-btn'));
    const slide3 = screen.getByTestId('onboarding-slide-ai-config');
    expect(slide3.querySelector('img')).toHaveAttribute('src', '/onboarding/guide-ai-config.webp');

    // Prev -> directional slide-prev back to slide 2
    fireEvent.click(screen.getByTestId('onboarding-prev-btn'));
    expect(screen.getByTestId('onboarding-slide-split-notes').className).toContain(
      'na-guide-slide-prev'
    );

    // Zero file paths and no bottom highlight pill chips anywhere in guide
    expect(modal.textContent).not.toMatch(/notes\/|sources\/|local_workspace/i);
    expect(modal).not.toHaveTextContent('多本空间独立隔离');

    // Top-right Skip completes onboarding and closes
    fireEvent.click(screen.getByTestId('onboarding-skip-btn'));
    expect(window.localStorage.getItem(ONBOARDING_COMPLETED_KEY)).toBe('true');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
