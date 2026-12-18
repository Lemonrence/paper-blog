# Paper Blog

Paper Blog 是一个单人自托管的轻量博客，在后台写 Markdown，公开文章发布为静态 HTML，也可以设为私密或凭密码阅读。

## 功能

- 可视化编辑和源码编辑共用一份 Markdown。
- 草稿自动保存，可查历史版本、定时发布或撤回。
- 支持代码高亮、KaTeX 公式和 Mermaid 图表。
- 图片和视频保存在本机，可在媒体库里管理。
- 发布时生成归档、RSS 和站点地图。
- 后台可创建、校验和恢复内容快照。

## 本地运行

需要 Node.js 24（24.15 起）和 pnpm 10.28.2。

```sh
pnpm install --frozen-lockfile
pnpm init-admin
pnpm dev
```

首次运行用 `pnpm init-admin` 设置管理员邮箱和密码。以后只需 `pnpm dev`。
后台地址为 <http://localhost:3317/admin>。

## Docker Compose 部署

把 `.env.example` 复制为 `.env`，填写以下配置。

- `BETTER_AUTH_URL` 填站点的 HTTPS 地址，例如 `https://blog.example.com`，不带路径。
- `BETTER_AUTH_SECRET` 至少 32 个随机字符，可用 `openssl rand -hex 32` 生成。单独保存，升级时沿用。
- `BACKUP_DIR` 默认为 `./backups`，宿主机上的目录需允许容器用户（UID 1000）写入。

首次部署时运行下面的命令。已有管理员就跳过 `init-admin`。

```sh
docker compose build app
docker compose run --rm app pnpm init-admin
docker compose run --rm app pnpm blog rebuild
docker compose up -d
```

在宿主机上把 HTTPS 请求转发到 `127.0.0.1:8080`，保留原始 Host。
只有外层代理会覆盖 `X-Real-IP` 时，才设置 `BLOG_TRUSTED_PROXY=web`。

SQLite 数据库默认放在 `data/`，Compose 用命名卷挂载到 `/app/data`。
不要把整个数据目录设为静态站点根目录。Nginx 只需读取发布卷。

## 常用命令

- `pnpm theme:dev` 用示例文章预览默认主题，地址为 <http://127.0.0.1:5317/>。
- `pnpm typecheck` 检查 TypeScript 和 Vue 类型。
- `pnpm test` 运行单元和集成测试。
- `pnpm build` 构建生产版本。
- `pnpm blog rebuild` 用当前主题重新生成已发布页面。
- `pnpm blog backup` 备份数据库、媒体和主题。用 Compose 部署时运行 `docker compose exec app pnpm blog backup`。

## 许可

代码采用 [MIT](LICENSE)，Newsreader 字体采用 [SIL Open Font License 1.1](themes/default/fonts/newsreader-license/OFL.txt)。
