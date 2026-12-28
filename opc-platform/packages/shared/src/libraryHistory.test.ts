import { expect, it, vi } from 'vitest';
import { loadLibraryHistory, type LibraryHistoryPage } from './libraryHistory';

const emptyPage: LibraryHistoryPage = {
  artifacts: [],
  messages: [],
  nextCursor: { source: 'message' },
};

it('中间页没有有效条目时继续加载，遇到重复游标时终止', async () => {
  const listPage = vi.fn(async () => emptyPage);
  await expect(loadLibraryHistory(listPage, new AbortController().signal)).rejects.toThrow(
    '分页未向前推进',
  );
  expect(listPage).toHaveBeenCalledTimes(2);
});

it('离开页面或切换主机后丢弃返回结果，不继续请求历史', async () => {
  const controller = new AbortController();
  const listPage = vi.fn(async () => {
    controller.abort();
    return emptyPage;
  });
  await expect(loadLibraryHistory(listPage, controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(listPage).toHaveBeenCalledTimes(1);
});
