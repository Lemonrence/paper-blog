import type { PageModel } from '../../shared/page-model'
import { readingStats } from '../../shared/reading'

// 主题预览只用虚构内容，避免读取站点数据库和私有媒体。
export const origin = 'http://127.0.0.1:5317'
const site = { title: 'Limerence', description: '', home: '/about/' }
const tagUrl = (name: string) => `/tags/${encodeURIComponent(name)}/`

function article(
  slug: string,
  title: string,
  date: string,
  tags: string[],
  description: string,
  contentHtml: string,
  sections: string[] = [],
): NonNullable<PageModel['post']> {
  return {
    url: `/posts/${slug}/`,
    title,
    date,
    description,
    contentHtml,
    ...readingStats(contentHtml.replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/gi, ' ').replace(/<[^>]+>/g, ' ')),
    tags: tags.map((name) => ({ name, url: tagUrl(name) })),
    toc: sections.map((text, i) => ({ id: `section-${i + 1}`, text })),
  }
}

const articles = [
  article(
    'lamplight',
    '海边的路灯，几点亮起来？',
    '2026-05-18',
    ['散步', 'C++'],
    '在同一段海堤走了七天，记下第一盏灯亮起的时刻。回家后，我给桌上的小灯也写了一个定时器。',
    `
<p>星期一傍晚，我在海堤边等朋友。背后传来很轻的一声响，面前的影子忽然变成了两条。抬头才发现，沿着岸边那一排弯弯的路灯，从近到远，已经亮了一半。</p>
<p>朋友迟到了十分钟。等他的时候，我在手机备忘录里敲下第一行：<strong>星期一，18:47，晴。</strong></p>
<h2 id="section-1">七个傍晚</h2>
<p>接下来几天，我下班后都绕远一点，从靠海的这一边回去。走到第三棵榕树旁就停下，选一张能看清灯罩的长椅，把手机扣在膝盖上。</p>
<figure><img width="1200" height="620" src="/shore.svg" alt="暮色里的海堤，第一盏路灯映在水面上"><figcaption>星期三，云层压得很低，远山只剩一层轮廓。</figcaption></figure>
<p>最早的一天和最晚的一天差了十六分钟。把七条记录按时间排好，正中间那个数是 18:49。我决定先用它试试。</p>
<table><thead><tr><th>日期</th><th>天气</th><th>亮灯时间</th></tr></thead><tbody><tr><td>周一</td><td>晴</td><td>18:47</td></tr><tr><td>周三</td><td>阵雨</td><td>18:38</td></tr><tr><td>周日</td><td>晴</td><td>18:54</td></tr></tbody></table>
<h2 id="section-2">把时间折成一条线</h2>
<p>桌上有一盏接了开发板的旧台灯。为了让它也在这个时候亮起来，我把时刻换算成从零点开始的分钟数。<code>18 * 60 + 49</code> 看上去有点笨，但在串口里调试很方便。</p>
<pre class="shiki github-dark" style="background-color:#24292e;color:#e1e4e8" tabindex="0"><code><span class="line"><span style="color:#F97583">bool</span> <span style="color:#B392F0">lamp_on</span>(int hour, int minute) {</span>
<span class="line">    <span style="color:#F97583">const int</span> now = hour * <span style="color:#79B8FF">60</span> + minute;</span>
<span class="line">    <span style="color:#F97583">return</span> now &gt;= 18 * 60 + 49 &amp;&amp; now &lt; 23 * 60;</span>
<span class="line">}</span></code></pre>
<p>测试时先让时钟走到 18:48，再把它拨快一分钟。台灯啪地亮了。再试一次 22:59 和 23:00，确认它不会陪我熬一整夜。</p>
<blockquote><p>我想要的是进门时有一小片光，刚好够看清钥匙该放在哪里。</p></blockquote>
<h2 id="section-3">回到长椅上</h2>
<p>周日我带了相机，想录下灯亮的一瞬间。回来看才发现，画面里最先变化的是海水。风停了，亮线忽然从岸边一直铺到眼前。</p>
<p><a href="/player/" data-embed="/player/">看一段海堤的暮色（本地播放示例）</a></p>
<p>夏天还没到。下个月同一个时间，天应该比现在亮不少。到时候，我准备再去长椅上坐一星期。</p>`,
    ['七个傍晚', '把时间折成一条线', '回到长椅上'],
  ),
  article(
    'reading',
    '给中文长文留一点呼吸的地方',
    '2026-04-26',
    ['排版', 'CSS'],
    '调行距时，我总拿同一段文字试读。直到把手机带上地铁，才发现还有一处不对。',
    `
<p>坐在桌前，我习惯把窗口拉到很宽。可每天读得最久的地方，其实是回家路上的那班地铁。</p>
<p>车一晃，眼睛就容易跳到下一行。后来我给正文多留了两三个像素的行距，把行尾的英文长链接也放开了。</p>
<pre><code>.prose {
  line-height: 1.95;
  overflow-wrap: anywhere;
}</code></pre>
<p>第二天在同一站打开页面，这一次，读到换乘才抬头。</p>`,
  ),
  article(
    'rain',
    '雨停在旧书店门口',
    '2026-03-07',
    ['散步'],
    '一张夹在书页里的车票，把我带到了两条街外。',
    '<p>一本旧地图册里夹着一张褪色的车票。站名只剩最后两个字，刚好是街口那座桥的名字。</p><p>我问老板以前的车站在哪儿。他指了指门外，说，等这阵雨停了，顺着屋檐一直走就到。</p>',
  ),
  article(
    'negative',
    '从一卷过期的黑白胶片开始，重新认识每天都会经过的那条路',
    '2025-12-31',
    ['摄影', '散步'],
    '三十六次快门，同一条上班路。',
    '<p>我给自己定了个规矩：一天只拍一张，拍完就收好相机。第一张是早餐店蒸笼上冒出来的白汽。最后一张还是那家店，店门上贴了张手写的放假通知。</p>',
  ),
  article(
    'small-tools',
    '我留下的三个命令行小工具',
    '2025-08-12',
    ['工具'],
    '找文件、数行数，还有一个专门提醒我给花浇水。',
    '<p>换过两次电脑，最后总会从备份里翻出这三个脚本。</p><ul><li>按修改日期找文件。</li><li>只统计自己写过的行数。</li><li>周五关机前提醒我看看窗台上的薄荷。</li></ul>',
  ),
  article('first', '开篇', '2024-09-02', [], '', '<p>今天把第一篇文章放在这里。窗外刚放晴，先出去走走。</p>'),
]

export const posts = articles.map(({ title, url, date, description, tags }) => ({
  title,
  url,
  date,
  description,
  tags,
}))

export function fixture(path: string): PageModel {
  const base = { site, canonical: origin + path, posts: [] }
  if (path === '/')
    return { ...base, kind: 'index', title: site.title, posts: posts.slice(0, 4), next: '/page/2/' }
  if (path === '/page/2/')
    return { ...base, kind: 'index', title: '第 2 页', posts: posts.slice(4), previous: '/' }
  if (path === '/empty/') return { ...base, kind: 'index', title: '空列表' }
  if (path === '/writing/' || path === '/categories/notes/') {
    const demo = {
      ...articles[0]!,
      pinned: true,
      cover: '/shore.svg',
      category: { name: '随笔', url: '/categories/notes/' },
      url: '/writing/',
    }
    if (path === '/writing/') return { ...base, kind: 'post', title: demo.title, post: demo }
    return { ...base, kind: 'category', tag: '随笔', title: '随笔', posts: [demo] }
  }
  if (path === '/archive/') return { ...base, kind: 'archive', title: '文章归档', posts }
  if (path === site.home) {
    const post = article(
      'about',
      '关于这里',
      '2026-05-18',
      [],
      '',
      '<p>这是主题预览，文章与时间记录均为虚构。</p><p><a href="/">最新文章</a> · <a href="/archive/">归档</a> · <a href="/empty/">空列表</a> · <a href="/404.html">找不到页面</a></p>',
    )
    return { ...base, kind: 'post', title: post.title, post: { ...post, url: path } }
  }
  const i = articles.findIndex((post) => post.url === path)
  const post = articles[i]
  if (post)
    return {
      ...base,
      kind: 'post',
      title: post.title,
      post,
      previous: posts[i - 1]?.url,
      next: posts[i + 1]?.url,
    }
  const tag = posts.flatMap((item) => item.tags).find((item) => item.url === path)
  if (tag)
    return {
      ...base,
      kind: 'tag',
      title: tag.name,
      tag: tag.name,
      posts: posts.filter((item) => item.tags.some((t) => t.url === path)),
    }
  return { ...base, kind: '404', title: '未找到页面' }
}
