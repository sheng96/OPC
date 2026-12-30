import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { expect, it } from 'vitest';
import i18n from '@/shared/i18n';
import { StepGeneral } from '@/features/onboarding/ui/StepGeneral';
import { AppearancePage } from './AppearancePage';

it.each(['zh-CN', 'en-US'])(
  'keeps appearance and onboarding settings free of pet controls in %s',
  (locale) => {
    for (const page of [<AppearancePage key="appearance" />, <StepGeneral key="onboarding" />]) {
      const html = renderToStaticMarkup(
        <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>{page}</I18nextProvider>,
      );
      expect(html).toContain(locale === 'zh-CN' ? '字号' : 'Scale');
      expect(html).not.toMatch(/桌宠|桌面伙伴|desktop companion|buddyEnable|settings\.buddy/i);
      expect(html).not.toContain('buddy-companion');
    }
  },
);
