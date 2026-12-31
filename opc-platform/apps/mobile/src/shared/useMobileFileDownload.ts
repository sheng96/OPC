import { useCallback, useRef, useState } from 'react';
import { type FileDownloadResult } from './mobileFileActions';
import { useMobileI18n } from './mobileI18n';

export function useMobileFileDownload(showToast: (message: string) => void) {
  const { t } = useMobileI18n();
  const pendingRef = useRef(false);
  const [downloading, setDownloading] = useState(false);

  const runDownload = useCallback(
    async (action: () => Promise<FileDownloadResult>) => {
      if (pendingRef.current) return;
      pendingRef.current = true;
      setDownloading(true);
      showToast(t('正在准备下载…', 'Preparing download…'));
      try {
        const result = await action();
        switch (result) {
          case 'downloads':
            showToast(t('已保存到系统「下载」目录', 'Saved to the Downloads folder'));
            break;
          case 'saved':
            showToast(t('已保存到所选位置', 'Saved to the selected location'));
            break;
          case 'started':
            showToast(
              t('已发起下载，请查看浏览器下载列表', 'Download requested. Check browser downloads.'),
            );
            break;
          case 'cancelled':
            showToast(t('已取消保存', 'Save cancelled'));
            break;
          case 'failed':
            showToast(t('下载失败，请重试', 'Download failed. Please retry.'));
            break;
        }
      } catch {
        showToast(t('下载失败，请重试', 'Download failed. Please retry.'));
      } finally {
        pendingRef.current = false;
        setDownloading(false);
      }
    },
    [showToast, t],
  );

  return { downloading, runDownload };
}
