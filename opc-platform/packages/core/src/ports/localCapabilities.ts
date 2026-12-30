import type {
  LocalCapabilityApprovalRequest,
  LocalCapabilityDescriptor,
} from '@opc/shared/localCapabilities';

export interface LocalCapabilityInvokeInput {
  taskId?: string;
  capability: string;
  action: string;
  args?: Record<string, unknown>;
  approved?: boolean;
}

/**
 * 服务端看到的统一本机能力入口。
 *
 * 具体执行发生在已连接的桌面客户端；这里只负责把动作转成远程调用。
 * 测试可注入假实现，不需要真实客户端。
 */
export interface LocalCapabilityInvoker {
  listDescriptors(): readonly LocalCapabilityDescriptor[];
  invoke(input: LocalCapabilityInvokeInput): Promise<unknown>;
  forTask?(taskId: () => string | undefined): LocalCapabilityInvoker;
  disposeTask?(taskId: string): void | Promise<void>;
}

export class LocalCapabilityApprovalRequiredError extends Error {
  constructor(readonly approval: LocalCapabilityApprovalRequest) {
    super(`本机能力操作需要用户审批：${approval.title}`);
    this.name = 'LocalCapabilityApprovalRequiredError';
  }
}
