import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/shared/i18n';
import { DesktopPage } from './DesktopPage';

afterEach(() => vi.unstubAllGlobals());
describe('DesktopPage', () => {
  it.each(['zh-CN', 'en-US'])('恢复原版控制设置且 %s 文案完整', (locale) => {
    vi.stubGlobal('window', { opc: { desktop: {} } });
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
        <DesktopPage />
      </I18nextProvider>,
    );
    expect(html).not.toMatch(/settings\.desktop\./);
    expect(html).not.toMatch(/settings\.page\./);
    expect(html).toContain(locale === 'zh-CN' ? '桌面应用' : 'Desktop');
  });
});
