import { WareWorkspace } from './wareShared';

/**
 * 900203 菜谱设置。
 *
 * “菜谱”在系统里指食堂可售的菜品清单：类别决定归类与筛选维度，
 * 信息维护编号、名称、售价、折扣、拼音码、图片。数据落在 XF_WareType / XF_WareInfo，
 * System_No=SF 与商品档案（System_No=XF）共用同一套表结构。
 */
export default function ConsumeMenuPage() {
  return (
    <WareWorkspace
      systemNo="SF"
      usage="menu"
      title="菜谱设置"
      itemLabel="菜品"
      permPrefix="menu"
      description={
        '菜谱类别与菜谱信息两页签：类别决定归类与筛选维度，信息维护编号、名称、售价、折扣、图片\n' +
        '拼音码按名称自动生成，锁定后不再随名称变化；图片存放在 XF_WareInfoPhoto，与 CS 同表'
      }
    />
  );
}
