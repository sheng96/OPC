import { useLocation, useOutlet } from 'react-router-dom';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AssistantActivity } from '@opc/shared/ipc';
import { useCompanySync } from '@/entities/company/model/useCompany';
import { useBillingSync } from '@/entities/billing/model/useBilling';
import { BackgroundLayer } from '@/shared/ui/BackgroundLayer';
import { FestivalAmbientLayer } from '@/shared/ui/FestivalAmbientLayer';
import { useUiPrefs } from '@/shared/prefs/useUiPrefs';
import { useResolvedFestivalTheme } from '@/shared/theme/useResolvedFestivalTheme';
import { NavRail } from '@/widgets/nav-rail/NavRail';
import { TitleBar } from '@/widgets/title-bar/TitleBar';
import { BuddyCompanion } from '@/widgets/buddy-companion/BuddyCompanion';
import { ChatSearchModal } from '@/features/chat/ui/ChatSearchModal';
import { NewChatConfirmModal } from '@/features/chat/ui/NewChatConfirmModal';
import { OfficePreviewModal } from '@/features/doc-preview/ui/OfficePreviewModal';
import { SelectionTranslateLayer } from '@/features/translation/ui/SelectionTranslateLayer';
import { useOnboardingOpen } from '@/features/onboarding/model/onboardingStore';
import { useAppUpdatesSync } from '@/features/updates/model/useAppUpdates';
import { AppUpdateModal } from '@/features/updates/ui/AppUpdateModal';
import { useAppShortcuts } from '@/shared/shortcuts/useAppShortcuts';
import { useShortcutsSync } from '@/shared/shortcuts/useShortcuts';
import { TaskWorkbench } from '@/widgets/task-workbench/TaskWorkbench';
import { createAvatarThumbnail, generateAvatar } from '@/features/buddy-avatar/generateAvatar';

const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';

/**
 * One rounded desktop window contains the navigation rail and routed content.
 * The title bar belongs to the content column so it doesn't split the rail away
 * from the page. `min-h-0` keeps chat scrolling independent from the composer.
 */
export function AppShell() {
  const location = useLocation();
  const isChat = location.pathname.startsWith('/chat') || location.pathname === '/';
  const isSettings = location.pathname.startsWith('/settings');
  const [searchOpen, setSearchOpen] = useState(false);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [chatActivity, setChatActivity] = useState<AssistantActivity>();
  const [welcomeVisible, setWelcomeVisible] = useState(false);
  const outlet = useOutlet({ setChatActivity, setWelcomeVisible });
  // Keep the chat subtree mounted so Virtuoso retains its measured rows and scroll position.
  const cachedChatOutlet = useRef<ReactNode>(null);
  if (isChat && outlet) cachedChatOutlet.current = outlet;
  useCompanySync();
  useBillingSync();
  useAppUpdatesSync();
  useShortcutsSync();
  useEffect(() => {
    const avatar = window.opc?.avatar;
    if (!avatar) return undefined;
    return avatar.onGenerated((result) => {
      void generateAvatar(
        () => Promise.resolve(result),
        createAvatarThumbnail,
        () => true,
      );
    });
  }, []);
  const background = useUiPrefs((state) => state.background);
  const themeMode = useUiPrefs((state) => state.themeMode);
  const festivalTheme = useResolvedFestivalTheme();
  const [prefersDark, setPrefersDark] = useState(
    () => typeof window !== 'undefined' && Boolean(window.matchMedia?.(DARK_MEDIA_QUERY).matches),
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const media = window.matchMedia(DARK_MEDIA_QUERY);
    const onChange = (event: MediaQueryListEvent) => setPrefersDark(event.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const resolvedTheme: 'light' | 'dark' =
    themeMode === 'dark' || (themeMode === 'system' && prefersDark) ? 'dark' : 'light';
  const onboardingOpen = useOnboardingOpen();
  useAppShortcuts({
    isChat,
    welcomeVisible,
    searchOpen,
    newChatOpen,
    disabled: onboardingOpen,
    resolvedTheme,
    onToggleSearch: () => setSearchOpen((open) => !open),
    onOpenNewChat: () => setNewChatOpen(true),
  });

  return (
    <div className="buddy-viewport relative isolate flex h-full w-full overflow-hidden">
      <BackgroundLayer background={background} isOpaqueRoute={!isChat && !isSettings} />
      <div className="buddy-desktop relative z-10 flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden">
        <div className="buddy-layout relative flex min-h-0 flex-1 overflow-hidden">
          <FestivalAmbientLayer
            festivalTheme={festivalTheme}
            activeRouteIsChat={isChat}
            hasTransparentCanvas={isChat || isSettings}
          />
          <NavRail />
          <div className="buddy-main relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <TitleBar
              floating={!isChat}
              searchEnabled={isChat}
              onToggleSearch={() => setSearchOpen((open) => !open)}
              newChatEnabled={isChat}
              newChatDisabled={welcomeVisible}
              onNewChat={() => setNewChatOpen(true)}
              showChatStatus={isChat}
              chatActivity={isChat ? chatActivity : undefined}
            />
            <div className="relative z-10 flex min-h-0 flex-1 overflow-hidden">
              <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                <div
                  aria-hidden={!isChat}
                  inert={!isChat}
                  className={`absolute inset-0 flex min-h-0 min-w-0 flex-col overflow-hidden ${isChat ? 'visible' : 'invisible pointer-events-none'}`}
                >
                  {isChat ? outlet : cachedChatOutlet.current}
                </div>
                {!isChat ? (
                  <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                    {outlet}
                  </div>
                ) : null}
              </div>
              {isChat ? <TaskWorkbench /> : null}
            </div>
          </div>
        </div>
        <BuddyCompanion
          activity={chatActivity}
          hidden={isChat && welcomeVisible}
          isOnChatPage={isChat}
        />
      </div>
      {searchOpen ? <ChatSearchModal onClose={() => setSearchOpen(false)} /> : null}
      {newChatOpen ? <NewChatConfirmModal onClose={() => setNewChatOpen(false)} /> : null}
      <OfficePreviewModal />
      <SelectionTranslateLayer />
      <AppUpdateModal />
    </div>
  );
}
