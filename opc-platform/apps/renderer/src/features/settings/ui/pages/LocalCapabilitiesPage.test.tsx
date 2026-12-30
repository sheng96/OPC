import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/shared/i18n';
import { LocalCapabilitiesPage } from './LocalCapabilitiesPage';

afterEach(() => vi.unstubAllGlobals());
describe('LocalCapabilitiesPage', () => {
  it.each(['zh-CN', 'en-US'])('%s 设置页显示多电脑规则且文案完整', (locale) => {
    vi.stubGlobal('window', {});
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
        <MemoryRouter>
          <LocalCapabilitiesPage />
        </MemoryRouter>
      </I18nextProvider>,
    );
    expect(html).not.toMatch(/settings.(localCapabilities|browser|page)./);
    expect(html).toContain(
      locale === 'zh-CN'
        ? '请只在目标电脑开启本机浏览器'
        : 'enable Local browser only on the intended computer',
    );
    expect(html).toContain(
      locale === 'zh-CN'
        ? '每个浏览器同时只接受一个任务'
        : 'Each browser accepts one task at a time',
    );
  });
});
