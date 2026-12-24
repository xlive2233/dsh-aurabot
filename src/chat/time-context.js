/** 每轮生成一行本机时间；按 2A 规则 2 属易变临时事实，注册为动态 context，不作为常驻 section（旧 #79：不要并入常驻提示词）。 */
export function currentTimeLine(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  const h = now.getHours()
  const period = h < 6 ? '凌晨' : h < 12 ? '上午' : h < 14 ? '中午' : h < 18 ? '下午' : '晚上'
  return `【当前本机时间】${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} 星期${'日一二三四五六'[now.getDay()]} ${period} ${pad(h)}:${pad(now.getMinutes())}（以此判断时段，不以图片为准）。`
}
