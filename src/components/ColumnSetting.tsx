import { useState } from 'react';
import type { Key } from 'react';
import { Button, Checkbox, Popover, Space } from 'antd';
import { SettingOutlined } from '@ant-design/icons';

/** 与 antd Checkbox.Group 的取值类型保持一致（antd 未直接导出该类型） */
type CheckboxValueType = string | number | boolean;

/**
 * 列表列设置：让用户在页面上自行决定显示哪些列。
 *
 * 背景：列表页默认只摆常用列，编辑页里的字段无法一屏看全。
 * 这里把所有字段都做成「可选列」，默认全部显示，用户可按需隐藏；
 * 选择结果存 localStorage，下次进入页面保持。
 */

export interface ColumnOption {
  /** 与 Table 列的 key 一致 */
  key: string;
  /** 列标题 */
  title: string;
}

function readHidden(storageKey: string): string[] | null {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string');
    }
  } catch {
    /* 隐私模式或数据损坏时忽略，走默认值 */
  }
  return null;
}

function writeHidden(storageKey: string, keys: string[]): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(keys));
  } catch {
    /* 同上，静默失败 */
  }
}

export interface ColumnSettingController {
  /** 被隐藏列的 key */
  hiddenKeys: string[];
  setHiddenKeys: (keys: string[]) => void;
  /** 显示全部列 */
  showAll: () => void;
  /** 恢复默认（通常为全部显示） */
  reset: () => void;
}

export function useColumnSetting(storageKey: string, defaultHidden: string[] = []): ColumnSettingController {
  const [hiddenKeys, setHiddenKeysState] = useState<string[]>(() => readHidden(storageKey) ?? defaultHidden);

  const setHiddenKeys = (keys: string[]) => {
    setHiddenKeysState(keys);
    writeHidden(storageKey, keys);
  };

  return {
    hiddenKeys,
    setHiddenKeys,
    showAll: () => setHiddenKeys([]),
    reset: () => setHiddenKeys(defaultHidden),
  };
}

interface ColumnSettingButtonProps {
  options: ColumnOption[];
  hiddenKeys: string[];
  onChange: (keys: string[]) => void;
  onShowAll: () => void;
  onReset: () => void;
}

export function ColumnSettingButton({
  options,
  hiddenKeys,
  onChange,
  onShowAll,
  onReset,
}: ColumnSettingButtonProps) {
  const checked = options.filter((option) => !hiddenKeys.includes(option.key)).map((option) => option.key);

  const handleChange = (next: CheckboxValueType[]) => {
    onChange(options.filter((option) => !next.includes(option.key)).map((option) => option.key));
  };

  const content = (
    <div style={{ width: 220, maxHeight: 360, overflowY: 'auto' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 8,
        }}
      >
        <span className="card-muted">
          已显示 {checked.length}/{options.length} 列
        </span>
        <Space size={4}>
          <Button type="link" size="small" style={{ padding: 0 }} onClick={onShowAll}>
            全部显示
          </Button>
          <Button type="link" size="small" style={{ padding: 0 }} onClick={onReset}>
            恢复默认
          </Button>
        </Space>
      </div>
      <Checkbox.Group value={checked} onChange={handleChange}>
        <Space direction="vertical" size={2}>
          {options.map((option) => (
            <Checkbox key={option.key} value={option.key}>
              {option.title}
            </Checkbox>
          ))}
        </Space>
      </Checkbox.Group>
    </div>
  );

  return (
    <Popover content={content} title="列设置" trigger="click" placement="bottomRight">
      <Button icon={<SettingOutlined />}>列设置</Button>
    </Popover>
  );
}

/** 由 Table 列定义生成列设置选项，跳过操作列等固定列 */
export function toColumnOptions(columns: { key?: Key; title?: unknown }[]): ColumnOption[] {
  return columns
    .filter((column) => column.key != null && column.key !== 'actions' && typeof column.title === 'string')
    .map((column) => ({ key: String(column.key), title: String(column.title) }));
}
