import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CLOSE_BEHAVIOR_STORAGE_KEY, useAppStore } from '@/stores/useAppStore';
import { WindowControls } from '@/components/WindowControls';
import { CloseConfirmModal } from '@/components/CloseConfirmModal';

const { mockHideToTray, mockExitApp } = vi.hoisted(() => ({
  mockHideToTray: vi.fn(async () => true),
  mockExitApp: vi.fn(async () => {}),
}));

vi.mock('@/api/tauriBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/tauriBridge')>();
  return {
    ...actual,
    hideToTray: mockHideToTray,
    exitApp: mockExitApp,
  };
});

describe('v1.0.1 Close Confirm Modal, System Tray Preference & WindowControls', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockHideToTray.mockClear();
    mockExitApp.mockClear();
    useAppStore.setState({
      language: 'zh-CN',
      closeBehavior: 'ask',
      closeConfirmOpen: false,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('opens CloseConfirmModal with two radio options on × click and confirms tray without persisting when unchecked', async () => {
    render(
      <>
        <WindowControls forceVisible />
        <CloseConfirmModal />
      </>
    );

    fireEvent.click(screen.getByTestId('window-close-btn'));
    expect(await screen.findByTestId('close-confirm-modal')).toBeInTheDocument();
    expect(screen.getByTestId('close-action-tray')).toHaveTextContent('缩小到系统托盘');
    expect(screen.getByTestId('close-action-tray')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('close-action-quit')).toHaveTextContent('完全关闭程序');

    fireEvent.click(screen.getByTestId('close-confirm-btn'));

    await waitFor(() => {
      expect(mockHideToTray).toHaveBeenCalledTimes(1);
    });
    expect(useAppStore.getState().closeBehavior).toBe('ask');
    expect(window.localStorage.getItem(CLOSE_BEHAVIOR_STORAGE_KEY)).toBeNull();
  });

  it('remembers minimize-to-tray preference when checkbox is checked and skips modal next time', async () => {
    render(
      <>
        <WindowControls forceVisible />
        <CloseConfirmModal />
      </>
    );

    fireEvent.click(screen.getByTestId('window-close-btn'));
    await screen.findByTestId('close-confirm-modal');

    fireEvent.click(screen.getByTestId('close-action-tray'));
    fireEvent.click(screen.getByTestId('close-remember-checkbox'));
    fireEvent.click(screen.getByTestId('close-confirm-btn'));

    await waitFor(() => {
      expect(mockHideToTray).toHaveBeenCalledTimes(1);
    });
    expect(useAppStore.getState().closeBehavior).toBe('tray');
    expect(window.localStorage.getItem(CLOSE_BEHAVIOR_STORAGE_KEY)).toBe('tray');

    // Second click on × goes straight to tray without reopening modal
    fireEvent.click(screen.getByTestId('window-close-btn'));
    await waitFor(() => {
      expect(mockHideToTray).toHaveBeenCalledTimes(2);
    });
    expect(useAppStore.getState().closeConfirmOpen).toBe(false);
  });

  it('remembers complete quit preference when checkbox is checked and exits directly next time', async () => {
    render(
      <>
        <WindowControls forceVisible />
        <CloseConfirmModal />
      </>
    );

    fireEvent.click(screen.getByTestId('window-close-btn'));
    await screen.findByTestId('close-confirm-modal');

    fireEvent.click(screen.getByTestId('close-action-quit'));
    expect(screen.getByTestId('close-action-quit')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByTestId('close-remember-checkbox'));
    fireEvent.click(screen.getByTestId('close-confirm-btn'));

    await waitFor(() => {
      expect(mockExitApp).toHaveBeenCalledTimes(1);
    });
    expect(useAppStore.getState().closeBehavior).toBe('quit');
    expect(window.localStorage.getItem(CLOSE_BEHAVIOR_STORAGE_KEY)).toBe('quit');

    await act(async () => {
      await useAppStore.getState().requestAppClose();
    });
    expect(mockExitApp).toHaveBeenCalledTimes(2);
    expect(useAppStore.getState().closeConfirmOpen).toBe(false);
  });
});
