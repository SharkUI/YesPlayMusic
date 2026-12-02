# Web 发行版

本分支基于上游 v0.4.11。播放器源码在 src，浏览器向同源 /api 请求。该目录维护 Node 运行服务、容器构建文件和已锁定的 API 依赖。音乐由网易云返回，部分作品按账号权限仅支持试听。浏览器登录状态与部署主机私密材料留在运行环境。

## 复现首个 Web 构建

在一次性干净的工作树根目录，使用 Node 20 和 Yarn Classic。试用构建将锁文件的 npm 下载主机替换为官方 registry，保留 integrity。Electron 插件在加载配置时需要一个路径，Web 构建本身只使用 Vue 入口。

```sh
node -e "const fs=require('fs');const p='yarn.lock';fs.writeFileSync(p,fs.readFileSync(p,'utf8').replaceAll('https://registry.npmmirror.com/','https://registry.npmjs.org/').replaceAll('https://registry.yarnpkg.com/','https://registry.npmjs.org/'))"
ELECTRON_SKIP_BINARY_DOWNLOAD=1 yarn install --frozen-lockfile --ignore-engines --ignore-scripts
ELECTRON_OVERRIDE_DIST_PATH="$PWD/node_modules/electron" NODE_OPTIONS=--openssl-legacy-provider VUE_APP_NETEASE_API_URL=/api VUE_APP_ARTWORK_RELAY=1 ./node_modules/.bin/vue-cli-service build
mkdir -p deploy/web/web
cp -R dist/. deploy/web/web/
docker build -t yesplaymusic-web:local deploy/web/
```

服务在容器内使用 8080，宿主回环入口为 127.0.0.1:17981。反向代理先验证浏览器的实际来源、Host 和 Origin，再将请求交给固定回环入口。部署位置及管理命令由内网仓库 deploy/yesplaymusic/README.md 维护。

Web 构建的 VUE_APP_ARTWORK_RELAY=1 启用同源封面与头像。服务仅从网易云图片节点读取固定格式的图片对象，不转发凭据或跟随重定向。缓存由浏览器持有。

启用播放归档时再设置构建变量 `VUE_APP_PLAY_ARCHIVE=1`，服务端设置 `PLAY_ARCHIVE_INBOX` 指向仅供投递的私有绑定目录。Howler 开始播放后才投递，任务包含短时本机媒体句柄、原始音乐的长度和 MD5、歌名与艺人。202 表示已入队。宿主处理下载与镜像，存储路径独立于播放器。Web 归档既不需要浏览器保存目录授权，也不向宿主传递账号 Cookie。

## 手机布局

手机浏览器与 Home 内嵌窗口按自身视口布局。小于 768 CSS 像素及短屏触摸横屏使用底部四项导航；音乐库的头像可打开账号菜单。点曲名开始播放，点行尾菜单加入队列，点迷你播放条曲名展开封面、进度、歌词和队列。共享的 Player 和 Vuex 状态负责播放、收藏和归档。响应式样式入口为 src/assets/css/mobile.scss。

回归时分别检查独立页及 Home 内嵌，覆盖匿名搜索和有数据的音乐库。验证缩放与旋转、列表最后一行、连续切页播放、单击只发一次归档、桌面双击与右键，以及已有 Service Worker 客户端的更新。

## 内网共享播放账号

在受信任的内网部署中，可同时设置 Web 构建变量 `VUE_APP_SHARED_PLAYBACK=1` 和服务环境变量 `SHARED_MUSIC_DIR`。后者指向一个专用持久化挂载，目录由容器运行用户独占并可写（0700），放在静态资源与镜像构建上下文之外。首次打开 `/login/account`，用网易云 App 扫码确认。新设备随后直接打开首页或音乐库。已有个人登录的浏览器继续使用自己的会话。

共享扫码结果只由服务处理，凭据以 0600 权限保存在该挂载的 `session.json`。读取歌曲、推荐和歌单的请求使用服务端会话。共享访问仅限浏览与播放，个人账号修改操作仍需个人会话。扫码入口在共享账号有效期间不能替换该账号，网易云确认会话失效后可再次扫码。普通网络中断保留已有会话。可用 `node --test deploy/web/shared-session.test.cjs` 检查会话持久化和访问范围。
