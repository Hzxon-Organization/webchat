# Changelog

## [0.36.1](https://github.com/Hzxon-Organization/webchat/compare/v0.36.0...v0.36.1) (2026-12-31)


### Bug Fixes

* Ask before typed text goes (K-537) ([#962](https://github.com/Hzxon-Organization/webchat/issues/962)) ([5976529](https://github.com/Hzxon-Organization/webchat/commit/59765296fde615a92d46284dc2f7819cbe43a2e4))
* **desktop:** Let Windows apps update (K-535) ([#957](https://github.com/Hzxon-Organization/webchat/issues/957)) ([eef338e](https://github.com/Hzxon-Organization/webchat/commit/eef338e06767bed3b1b0dfefced6220b9f0ba536))
* Keep slow uploads and typed text (K-536) ([#961](https://github.com/Hzxon-Organization/webchat/issues/961)) ([4715b5f](https://github.com/Hzxon-Organization/webchat/commit/4715b5fab6c1673d626b885decc7fd8a1fdbb4f9))

## [0.36.0](https://github.com/Hzxon-Organization/webchat/compare/v0.35.23...v0.36.0) (2026-12-30)


### ⚠ BREAKING CHANGES

* an installed coding agent stops working. Remove it with `webchat-agent uninstall`.

### Features

* **board:** Assign and drag tickets (R-137) ([#955](https://github.com/Hzxon-Organization/webchat/issues/955)) ([569cf07](https://github.com/Hzxon-Organization/webchat/commit/569cf07e94af0ac6b23fb4d119a160cba623536d))
* Make WebChat a ticket manager (R-136) ([#954](https://github.com/Hzxon-Organization/webchat/issues/954)) ([cf12375](https://github.com/Hzxon-Organization/webchat/commit/cf1237563066eb71fa0b329c2be3d1e3249d58ea))


### Bug Fixes

* **agent:** Reuse the check-in connection ([#951](https://github.com/Hzxon-Organization/webchat/issues/951)) ([0b82765](https://github.com/Hzxon-Organization/webchat/commit/0b827657ba431d957412a7673f9d3ef7c08534cc))

## [0.35.23](https://github.com/Hzxon-Organization/webchat/compare/v0.35.22...v0.35.23) (2026-12-28)


### Features

* **agent:** Allow up to 20 drafts per answer ([#914](https://github.com/Hzxon-Organization/webchat/issues/914)) ([dfebc2b](https://github.com/Hzxon-Organization/webchat/commit/dfebc2b68863e3f63904a2b189db84d3e7099c3c))
* **agents:** Show plan limits and usage history ([#919](https://github.com/Hzxon-Organization/webchat/issues/919)) ([39f1d6d](https://github.com/Hzxon-Organization/webchat/commit/39f1d6d0789428904367f5cd604e6070a020c8ec))


### Bug Fixes

* **agent:** Change a card's status from a chat ([#918](https://github.com/Hzxon-Organization/webchat/issues/918)) ([fcc32a6](https://github.com/Hzxon-Organization/webchat/commit/fcc32a64c1157b52a635b655b7f9a47d7501f582))
* **agent:** Keep characters of an approved edit ([#916](https://github.com/Hzxon-Organization/webchat/issues/916)) ([a0902aa](https://github.com/Hzxon-Organization/webchat/commit/a0902aa860e55a278e8f91b92c56e6bc4efc70a0))
* **agent:** Keep messages of a cut-off check-in ([#915](https://github.com/Hzxon-Organization/webchat/issues/915)) ([515079e](https://github.com/Hzxon-Organization/webchat/commit/515079edc2907c7b60962371663b82245cb2b1a8))
* **agent:** Land the 28 open bug fixes together ([#950](https://github.com/Hzxon-Organization/webchat/issues/950)) ([bbb3c99](https://github.com/Hzxon-Organization/webchat/commit/bbb3c99f6cfc533dcd72061f048b874af8896f48))
* **build:** Reload a tab on Bots or a grid ([#917](https://github.com/Hzxon-Organization/webchat/issues/917)) ([0cb75e1](https://github.com/Hzxon-Organization/webchat/commit/0cb75e1a302c05daa9a913f4c5648e173faeb0d1))

## [0.35.22](https://github.com/Hzxon-Organization/webchat/compare/v0.35.21...v0.35.22) (2026-12-27)


### Features

* **agent:** Continue a chat when its limit resets ([#913](https://github.com/Hzxon-Organization/webchat/issues/913)) ([55bccb8](https://github.com/Hzxon-Organization/webchat/commit/55bccb8ee1f980157416a9d43c92ae89f67f6fac))
* **agent:** Fork a chat from any answer ([#907](https://github.com/Hzxon-Organization/webchat/issues/907)) ([4f1f2f0](https://github.com/Hzxon-Organization/webchat/commit/4f1f2f0363e0372f311cdcd6806865e4e08377e1))
* **agent:** Give a chat its own worktree ([#895](https://github.com/Hzxon-Organization/webchat/issues/895)) ([29c6292](https://github.com/Hzxon-Organization/webchat/commit/29c629274a20d6a56283fab7c701e1a7e20ff3ba))
* **agent:** Go on with terminal sessions ([#893](https://github.com/Hzxon-Organization/webchat/issues/893)) ([5b8d3be](https://github.com/Hzxon-Organization/webchat/commit/5b8d3be71a462385fe18e346ed6865448b7c8b5a))
* **agent:** Open a pull request from a chat ([#906](https://github.com/Hzxon-Organization/webchat/issues/906)) ([be098b1](https://github.com/Hzxon-Organization/webchat/commit/be098b12b4d948cccd796077392f14f54f0fb0a9))
* **agent:** Run a coding task on a schedule ([#909](https://github.com/Hzxon-Organization/webchat/issues/909)) ([973081f](https://github.com/Hzxon-Organization/webchat/commit/973081f424bb636af6980b40052ff5af44193c89))
* **agents:** Comment on a chat's changed lines ([#912](https://github.com/Hzxon-Organization/webchat/issues/912)) ([30fb598](https://github.com/Hzxon-Organization/webchat/commit/30fb598b61cdc4fe3cd397ba4c1c2adb1d82adf3))
* **agents:** Drop files into an agent chat ([#894](https://github.com/Hzxon-Organization/webchat/issues/894)) ([0fde6b4](https://github.com/Hzxon-Organization/webchat/commit/0fde6b428cd6146f36bf4f2907075b9c9072ae12))
* **agent:** Send a queued message into a turn ([#910](https://github.com/Hzxon-Organization/webchat/issues/910)) ([085683d](https://github.com/Hzxon-Organization/webchat/commit/085683df31113d67c595984adc07b637ea52ec57))
* **agents:** Pin or snooze an agent chat ([#902](https://github.com/Hzxon-Organization/webchat/issues/902)) ([90120ea](https://github.com/Hzxon-Organization/webchat/commit/90120eab41909db8a6fa58769a58a2a7f8eb3cdc))
* **agents:** Rename an agent chat ([#899](https://github.com/Hzxon-Organization/webchat/issues/899)) ([1e66cc4](https://github.com/Hzxon-Organization/webchat/commit/1e66cc41466662b5ae67a8cae42957e4c41fe2d0))
* **agents:** Search the text of agent chats ([#897](https://github.com/Hzxon-Organization/webchat/issues/897)) ([6054979](https://github.com/Hzxon-Organization/webchat/commit/60549792a11e779997e9e38646d58cfec50b041e))
* **agents:** See all of a chat's changes ([#898](https://github.com/Hzxon-Organization/webchat/issues/898)) ([5c982c4](https://github.com/Hzxon-Organization/webchat/commit/5c982c4ed003d8d7d9588c90ac7c88e12407ddae))
* **e2ee:** Add a mark note for agent chats ([#891](https://github.com/Hzxon-Organization/webchat/issues/891)) ([54a7e53](https://github.com/Hzxon-Organization/webchat/commit/54a7e53b324cef15de545509a5c26f36aa584905))
* **e2ee:** Carry a chat's ask to publish ([#900](https://github.com/Hzxon-Organization/webchat/issues/900)) ([b1c9400](https://github.com/Hzxon-Organization/webchat/commit/b1c94003b2baaf7e4bb9d7263a9d5e701ce296a7))
* **e2ee:** Carry a chat's changes and diffs ([#896](https://github.com/Hzxon-Organization/webchat/issues/896)) ([327258d](https://github.com/Hzxon-Organization/webchat/commit/327258db17c1d6bf663328d07bc875e9e709ae4a))
* **e2ee:** Carry an agent's schedules ([#901](https://github.com/Hzxon-Organization/webchat/issues/901)) ([a117213](https://github.com/Hzxon-Organization/webchat/commit/a117213ab6c921e712f4e4dc2c5dc5f290123e62))
* **e2ee:** Carry queued replies in agent answers ([#887](https://github.com/Hzxon-Organization/webchat/issues/887)) ([660bc2b](https://github.com/Hzxon-Organization/webchat/commit/660bc2b1a8d832a828c8a046ac3681ec3f4ada90))
* **e2ee:** Let a prompt ask for a worktree ([#890](https://github.com/Hzxon-Organization/webchat/issues/890)) ([226dc0a](https://github.com/Hzxon-Organization/webchat/commit/226dc0a894ca9c6aab66f089126c0ef997bc7b86))
* **e2ee:** Let a prompt name a fork point ([#903](https://github.com/Hzxon-Organization/webchat/issues/903)) ([0638a7c](https://github.com/Hzxon-Organization/webchat/commit/0638a7c8fd024012e443d2af6e5c73352b3af047))
* **e2ee:** Let a reply join a running turn ([#908](https://github.com/Hzxon-Organization/webchat/issues/908)) ([bf261b6](https://github.com/Hzxon-Organization/webchat/commit/bf261b6a11f3ae68deb7b24f301513a74cdaa1ef))
* **e2ee:** Let a reply name its start time ([#905](https://github.com/Hzxon-Organization/webchat/issues/905)) ([4797b01](https://github.com/Hzxon-Organization/webchat/commit/4797b01f49753a2447430917cc1770a7555a9273))
* **github:** Show a pull request's diff ([#892](https://github.com/Hzxon-Organization/webchat/issues/892)) ([c9ccc58](https://github.com/Hzxon-Organization/webchat/commit/c9ccc58d2eac8c7cb830431e2bac8281f3882e6b))
* Queue a message while the agent works ([#889](https://github.com/Hzxon-Organization/webchat/issues/889)) ([2723b2f](https://github.com/Hzxon-Organization/webchat/commit/2723b2fb2b2bdde1bc4fb60f54cc135510b7841e))


### Bug Fixes

* **chat:** Stay at the end when content grows ([#911](https://github.com/Hzxon-Organization/webchat/issues/911)) ([441a823](https://github.com/Hzxon-Organization/webchat/commit/441a823784b923ae5dcda9152dd06d98553aa29f))

## [0.35.21](https://github.com/Hzxon-Organization/webchat/compare/v0.35.20...v0.35.21) (2026-12-26)


### Features

* Add agent text size setting ([#788](https://github.com/Hzxon-Organization/webchat/issues/788)) ([228ec59](https://github.com/Hzxon-Organization/webchat/commit/228ec59503763daef18ae11bc4b919adfafb7872))
* **agent:** Run every bot in a sandbox ([#785](https://github.com/Hzxon-Organization/webchat/issues/785)) ([64cafd8](https://github.com/Hzxon-Organization/webchat/commit/64cafd8559d91646b620496e28280c5b4962ee8b))
* **agents:** Quote selected text in agent box ([#789](https://github.com/Hzxon-Organization/webchat/issues/789)) ([c3c4d7e](https://github.com/Hzxon-Organization/webchat/commit/c3c4d7e377eb7cd7899cdbc9201a97148104e7d9))
* **client:** Color code and draw math in messages ([#790](https://github.com/Hzxon-Organization/webchat/issues/790)) ([de938a9](https://github.com/Hzxon-Organization/webchat/commit/de938a9bbcdc8ce90ae4cb90cd10c06805056765))
* **client:** Open a skill before approving it ([#860](https://github.com/Hzxon-Organization/webchat/issues/860)) ([08e4aa0](https://github.com/Hzxon-Organization/webchat/commit/08e4aa0228a56c83aca7540d94227579e7f086dd))
* **github:** Review pull requests from details ([#787](https://github.com/Hzxon-Organization/webchat/issues/787)) ([dd05693](https://github.com/Hzxon-Organization/webchat/commit/dd056939ac6c79307e8126527b25ea0f02ce8788))
* Keep computer awake while agent works ([#786](https://github.com/Hzxon-Organization/webchat/issues/786)) ([6339455](https://github.com/Hzxon-Organization/webchat/commit/63394556dd4a9797dfed9585ba8224e0971079a3))


### Bug Fixes

* **agent:** Answer a request left open at the end ([#863](https://github.com/Hzxon-Organization/webchat/issues/863)) ([2f51b14](https://github.com/Hzxon-Organization/webchat/commit/2f51b14a129eb74dc26755ce604d477cdd7f21f8))
* **agent:** Ask before taking an agent as yours ([#877](https://github.com/Hzxon-Organization/webchat/issues/877)) ([5c63e62](https://github.com/Hzxon-Organization/webchat/commit/5c63e62a547f8d134f79c42ee3dbc2adebfcb4ee))
* **agent:** End a Codex that is still starting ([#868](https://github.com/Hzxon-Organization/webchat/issues/868)) ([69e687d](https://github.com/Hzxon-Organization/webchat/commit/69e687dd6352eeb258b819cf32e8299bfbd01ad6))
* **agent:** Fail a Codex start whose process ended ([#870](https://github.com/Hzxon-Organization/webchat/issues/870)) ([8ce328f](https://github.com/Hzxon-Organization/webchat/commit/8ce328fdf4a95b0ae62e3a31d048cad0377d4473))
* **agent:** Find a harness that is an .exe ([#865](https://github.com/Hzxon-Organization/webchat/issues/865)) ([c05528a](https://github.com/Hzxon-Organization/webchat/commit/c05528abc62e776650c81a7be1f231ae1a685bf3))
* **agent:** Keep a later turn's error from a group ([#869](https://github.com/Hzxon-Organization/webchat/issues/869)) ([83e4fda](https://github.com/Hzxon-Organization/webchat/commit/83e4fda7cb9d5a199858f3a0832b57dd23f9dd9c))
* **agent:** Keep bots off Hermes ([#779](https://github.com/Hzxon-Organization/webchat/issues/779)) ([cf8f1f8](https://github.com/Hzxon-Organization/webchat/commit/cf8f1f88b62205d1d300e8b280d630fea5a6d198))
* **agent:** Open no debugger while it runs ([#838](https://github.com/Hzxon-Organization/webchat/issues/838)) ([e858f08](https://github.com/Hzxon-Organization/webchat/commit/e858f08428626c67e477f2f3d02633c1573aab36))
* **agent:** Put ACP default model first ([#773](https://github.com/Hzxon-Organization/webchat/issues/773)) ([d0ac82f](https://github.com/Hzxon-Organization/webchat/commit/d0ac82fa9fdc2961715214887d2460cc8dbc7b4f))
* **agent:** Repeat the list of folder projects ([#867](https://github.com/Hzxon-Organization/webchat/issues/867)) ([916b265](https://github.com/Hzxon-Organization/webchat/commit/916b265b1689ad202669f2f51208af14d0adafe7))
* **agent:** Repeat what it saved about each bot ([#859](https://github.com/Hzxon-Organization/webchat/issues/859)) ([3f7acb8](https://github.com/Hzxon-Organization/webchat/commit/3f7acb8e71131df04b24436b677bbb4370924a06))
* **agent:** Save the account file whole ([#815](https://github.com/Hzxon-Organization/webchat/issues/815)) ([a007fb7](https://github.com/Hzxon-Organization/webchat/commit/a007fb75e63a764fac6610b883c21572761a6511))
* **agent:** Say what a Codex patch does ([#884](https://github.com/Hzxon-Organization/webchat/issues/884)) ([7657910](https://github.com/Hzxon-Organization/webchat/commit/7657910a724ee7b429b95ae6f043c1b0352c193a))
* **agent:** Say when a run paused by itself ([#862](https://github.com/Hzxon-Organization/webchat/issues/862)) ([de7a101](https://github.com/Hzxon-Organization/webchat/commit/de7a1016481756f863f3b78c26364fbe68c6765d))
* **agent:** Say when Claude may leave its sandbox ([#882](https://github.com/Hzxon-Organization/webchat/issues/882)) ([18ec30c](https://github.com/Hzxon-Organization/webchat/commit/18ec30c6c68764e7fd31b2fde8ab4936433044ce))
* **agent:** Say where a Codex command may run ([#880](https://github.com/Hzxon-Organization/webchat/issues/880)) ([639f860](https://github.com/Hzxon-Organization/webchat/commit/639f860961acd40c2b3271df3e04ee028e918bbe))
* **agent:** Show what a Codex session really did ([#864](https://github.com/Hzxon-Organization/webchat/issues/864)) ([6adfe2e](https://github.com/Hzxon-Organization/webchat/commit/6adfe2e32811cdf8f7fde88ebf77e5cf3c82e558))
* **agent:** Show what a half-made Codex patch did ([#875](https://github.com/Hzxon-Organization/webchat/issues/875)) ([a415079](https://github.com/Hzxon-Organization/webchat/commit/a415079ef0ece378ed3ee4febe4326f4a6c68e0e))
* **agent:** Show what an ACP agent's call sends ([#874](https://github.com/Hzxon-Organization/webchat/issues/874)) ([04b7720](https://github.com/Hzxon-Organization/webchat/commit/04b7720a980cf8612446c777abe8e0650ce63899))
* **agent:** Show what Codex asks its owner ([#878](https://github.com/Hzxon-Organization/webchat/issues/878)) ([fd4879a](https://github.com/Hzxon-Organization/webchat/commit/fd4879a3aa87b5175d91df2d43c3ad0cb06c3daa))
* **agents:** Remove an agent while it sends ([#775](https://github.com/Hzxon-Organization/webchat/issues/775)) ([d7d46c0](https://github.com/Hzxon-Organization/webchat/commit/d7d46c0e1870b3f124b70908185fd270813fc8d0))
* **agent:** Start with a torn claude.json ([#861](https://github.com/Hzxon-Organization/webchat/issues/861)) ([d47529d](https://github.com/Hzxon-Organization/webchat/commit/d47529df505ccd04260e54bbc0865620de24e5e5))
* **agent:** Stop when the key record is lost ([#885](https://github.com/Hzxon-Organization/webchat/issues/885)) ([9cb525c](https://github.com/Hzxon-Organization/webchat/commit/9cb525cacac1552161f86b07f5d559913c2fd656))
* **agent:** Tie a skill tick to who approved it ([#843](https://github.com/Hzxon-Organization/webchat/issues/843)) ([c24e734](https://github.com/Hzxon-Organization/webchat/commit/c24e7340b3bc8f6802d3eeae201fa7adff45cb2d))
* **auth:** Let a sign-out last until it is heard ([#839](https://github.com/Hzxon-Organization/webchat/issues/839)) ([7943d5e](https://github.com/Hzxon-Organization/webchat/commit/7943d5efa980b3ca96a0af1bbc7156c17186925b))
* **board:** Keep the lines of a permission card ([#883](https://github.com/Hzxon-Organization/webchat/issues/883)) ([c37dfc1](https://github.com/Hzxon-Organization/webchat/commit/c37dfc12de0b0ee4f3420eca7f6ee9079e85ea27))
* **chat:** Ask before making a group's key ([#778](https://github.com/Hzxon-Organization/webchat/issues/778)) ([639e621](https://github.com/Hzxon-Organization/webchat/commit/639e6218e8a5d3392f9271af49bfe4fd361b77ac))
* **chat:** Refuse a chat that is not what it was ([#805](https://github.com/Hzxon-Organization/webchat/issues/805)) ([e904ba7](https://github.com/Hzxon-Organization/webchat/commit/e904ba77f9e13221f8711bfd49fa021f3d4bf570))
* **chat:** Take only a key that follows the last ([#800](https://github.com/Hzxon-Organization/webchat/issues/800)) ([df0b969](https://github.com/Hzxon-Organization/webchat/commit/df0b969a05a886f8d7986c49f30d2a5f517a2cf1))
* **client:** Bound what coloring code may take ([#811](https://github.com/Hzxon-Organization/webchat/issues/811)) ([96f99ea](https://github.com/Hzxon-Organization/webchat/commit/96f99eab0533403f3d5335db006d1e4db84fda46))
* **client:** End an open alert once it is read ([#829](https://github.com/Hzxon-Organization/webchat/issues/829)) ([42b1c92](https://github.com/Hzxon-Organization/webchat/commit/42b1c92872f901c90ae21ba9df6eb50182c64379))
* **client:** Keep messages sent at page start ([#845](https://github.com/Hzxon-Organization/webchat/issues/845)) ([3bb6ff0](https://github.com/Hzxon-Organization/webchat/commit/3bb6ff07e31ffa167d08b2f022bc1af5220c42ea))
* **client:** Limit what a page of texts draws ([#793](https://github.com/Hzxon-Organization/webchat/issues/793)) ([721165d](https://github.com/Hzxon-Organization/webchat/commit/721165d46c12735de879e295f1314cdbc005d6d5))
* **client:** Open a folder picker for skills ([#844](https://github.com/Hzxon-Organization/webchat/issues/844)) ([ddf535e](https://github.com/Hzxon-Organization/webchat/commit/ddf535eb4fd51b9e03356d17ce50f8a55f5f7f2c))
* **client:** Ring once at the first click ([#810](https://github.com/Hzxon-Organization/webchat/issues/810)) ([2023f72](https://github.com/Hzxon-Organization/webchat/commit/2023f72d923394b8aebe6e812628d9ff49fa1bea))
* **client:** Serve one account per page load ([#842](https://github.com/Hzxon-Organization/webchat/issues/842)) ([8d1a6ae](https://github.com/Hzxon-Organization/webchat/commit/8d1a6aed6103b1974063a5a46353d238a255199d))
* **client:** Share read docs between tabs ([#850](https://github.com/Hzxon-Organization/webchat/issues/850)) ([e0eb35c](https://github.com/Hzxon-Organization/webchat/commit/e0eb35cd047162ba9315679f72df4c73f6c61155))
* **client:** Show a stored message as sent ([#849](https://github.com/Hzxon-Organization/webchat/issues/849)) ([e01ae5c](https://github.com/Hzxon-Organization/webchat/commit/e01ae5c14ae3df7aead34a47f7bb533ff9f67654))
* **client:** Show code in unknown languages plain ([#813](https://github.com/Hzxon-Organization/webchat/issues/813)) ([4466b9f](https://github.com/Hzxon-Organization/webchat/commit/4466b9f485682d80081d797ecc92ff3dcc6a186d))
* **client:** Show the whole reason in a toast ([#826](https://github.com/Hzxon-Organization/webchat/issues/826)) ([30ac7ba](https://github.com/Hzxon-Organization/webchat/commit/30ac7ba7c6f23de466ac8e1ad1027a25de01d4cc))
* **client:** Sign out in browsers without push ([#796](https://github.com/Hzxon-Organization/webchat/issues/796)) ([b67c9b8](https://github.com/Hzxon-Organization/webchat/commit/b67c9b8def87bad0d348bd84755407fbddfa80fa))
* **client:** Skip the browser cache for the API ([#783](https://github.com/Hzxon-Organization/webchat/issues/783)) ([fc7395e](https://github.com/Hzxon-Organization/webchat/commit/fc7395ee2783653bdb7f0eb65a84247a7b17f769))
* **db:** Choose TLS by the host pg connects to ([#791](https://github.com/Hzxon-Organization/webchat/issues/791)) ([63e0edb](https://github.com/Hzxon-Organization/webchat/commit/63e0edb8f49d1d224260674d2189d0a4ce650193))
* **db:** Keep a plain connection plain ([#821](https://github.com/Hzxon-Organization/webchat/issues/821)) ([8996161](https://github.com/Hzxon-Organization/webchat/commit/8996161694fac4676f14a2684090d91392e69684))
* **db:** Let no parameter replace the TLS choice ([#814](https://github.com/Hzxon-Organization/webchat/issues/814)) ([947b8bc](https://github.com/Hzxon-Organization/webchat/commit/947b8bcffbf4e23dc62eb245d6cf5eb62d7e4397))
* **db:** Refuse an unknown sslmode ([#835](https://github.com/Hzxon-Organization/webchat/issues/835)) ([f62d5b3](https://github.com/Hzxon-Organization/webchat/commit/f62d5b31981eba6114c3e8576adefada8dae4202))
* **db:** Start with PGSSLNEGOTIATION set ([#833](https://github.com/Hzxon-Organization/webchat/issues/833)) ([f5d9929](https://github.com/Hzxon-Organization/webchat/commit/f5d9929251cac05a460e0f5178e4bccae4a264d0))
* **desktop:** Keep the AppImage's folder off PATH ([#828](https://github.com/Hzxon-Organization/webchat/issues/828)) ([97574b3](https://github.com/Hzxon-Organization/webchat/commit/97574b3e8c34173e41c1af032de183273f610b30))
* **desktop:** Let the agent open no debugger ([#837](https://github.com/Hzxon-Organization/webchat/issues/837)) ([182bb04](https://github.com/Hzxon-Organization/webchat/commit/182bb043897bb97b5fdbb3a41fe8935875c5ebe5))
* **desktop:** Open no console window on Windows ([#834](https://github.com/Hzxon-Organization/webchat/issues/834)) ([7059fce](https://github.com/Hzxon-Organization/webchat/commit/7059fce93f4465194988e15c4e25fe2b52e7daed))
* **desktop:** Open no debug port when packaged ([#807](https://github.com/Hzxon-Organization/webchat/issues/807)) ([a66c1be](https://github.com/Hzxon-Organization/webchat/commit/a66c1be6c235fc35b499d2e3e2ce4d204b5c0e7d))
* **desktop:** Start on Linux without libfuse2 ([#819](https://github.com/Hzxon-Organization/webchat/issues/819)) ([b5f1c12](https://github.com/Hzxon-Organization/webchat/commit/b5f1c122362cb12b53eef193bdd5ae3e8abf0207))
* **e2ee:** Check a file against its signed hash ([#847](https://github.com/Hzxon-Organization/webchat/issues/847)) ([32e1894](https://github.com/Hzxon-Organization/webchat/commit/32e18945b34cdad12deea0d1a4be13baae00a466))
* **e2ee:** Claim a chat's id before its key ([#836](https://github.com/Hzxon-Organization/webchat/issues/836)) ([e35e716](https://github.com/Hzxon-Organization/webchat/commit/e35e7168e2242637def14a253039d280adf4f6e7))
* **e2ee:** Compare the key in hand with its pin ([#806](https://github.com/Hzxon-Organization/webchat/issues/806)) ([e2edd05](https://github.com/Hzxon-Organization/webchat/commit/e2edd052cf9cd78380a4a6d9be322d421597b41c))
* **e2ee:** End a key once a member is gone ([#866](https://github.com/Hzxon-Organization/webchat/issues/866)) ([905c557](https://github.com/Hzxon-Organization/webchat/commit/905c5579c4fb94a038d4b2e422b801c51b4324fa))
* **e2ee:** Give no key to people without proof ([#857](https://github.com/Hzxon-Organization/webchat/issues/857)) ([a36fce9](https://github.com/Hzxon-Organization/webchat/commit/a36fce97015970fe186799fef928babb3ab6003d))
* **e2ee:** Keep a doc in the chat it belongs to ([#840](https://github.com/Hzxon-Organization/webchat/issues/840)) ([6bdda51](https://github.com/Hzxon-Organization/webchat/commit/6bdda519e1b31bbad3eca2f36e51204f613e69d0))
* **e2ee:** Keep a sent message as it was sealed ([#855](https://github.com/Hzxon-Organization/webchat/issues/855)) ([e3c9eee](https://github.com/Hzxon-Organization/webchat/commit/e3c9eee83e25397f5c4c94e468e0ab81165a3598))
* **e2ee:** Keep a team's docs in its first channel ([#846](https://github.com/Hzxon-Organization/webchat/issues/846)) ([e7abb79](https://github.com/Hzxon-Organization/webchat/commit/e7abb79942ede0fdc59b513dff9c05422bca0d87))
* **e2ee:** Keep every pin a device has saved ([#817](https://github.com/Hzxon-Organization/webchat/issues/817)) ([46eae4d](https://github.com/Hzxon-Organization/webchat/commit/46eae4d170fe2fe46d7835bffe102141a7503d6e))
* **e2ee:** Name the kind of chat in key ids ([#841](https://github.com/Hzxon-Organization/webchat/issues/841)) ([fdf3f4b](https://github.com/Hzxon-Organization/webchat/commit/fdf3f4b572017251edb08938be2a31854c10fe60))
* **e2ee:** Never send the password ([#801](https://github.com/Hzxon-Organization/webchat/issues/801)) ([a30c100](https://github.com/Hzxon-Organization/webchat/commit/a30c100431d6279dd529573d3386b1c8873e7d84))
* **e2ee:** Open a new chat only under its own id ([#823](https://github.com/Hzxon-Organization/webchat/issues/823)) ([9ca1554](https://github.com/Hzxon-Organization/webchat/commit/9ca15545773273f020948475403d67dd227d067c))
* **e2ee:** Share what tabs know about keys ([#832](https://github.com/Hzxon-Organization/webchat/issues/832)) ([4e11cf6](https://github.com/Hzxon-Organization/webchat/commit/4e11cf6942f428a83e8dd198963d56f4077d81d8))
* **github:** Decide Land from every check ([#827](https://github.com/Hzxon-Organization/webchat/issues/827)) ([b3bd8b8](https://github.com/Hzxon-Organization/webchat/commit/b3bd8b81ca1cb2d9efd7c73e7ed561e150c830f7))
* **github:** Explain repositories you cannot link ([#784](https://github.com/Hzxon-Organization/webchat/issues/784)) ([ef1fa94](https://github.com/Hzxon-Organization/webchat/commit/ef1fa94cd0e1b617293fea50002eeca7c4ee32c5))
* **github:** Name failed checks in the merge box ([#825](https://github.com/Hzxon-Organization/webchat/issues/825)) ([ededa66](https://github.com/Hzxon-Organization/webchat/commit/ededa66c98be1789534bfe79cc2d032181ab3ae7))
* **push:** Draw Bark IVs from 72 random bits ([#781](https://github.com/Hzxon-Organization/webchat/issues/781)) ([259fb31](https://github.com/Hzxon-Organization/webchat/commit/259fb310db5776c2431c2405133528912420e3da))
* **push:** Encrypt the links of Bark phones ([#803](https://github.com/Hzxon-Organization/webchat/issues/803)) ([d9c4d89](https://github.com/Hzxon-Organization/webchat/commit/d9c4d89a142e3180b08eadb8ae29ae5212d7653e))
* **push:** Encrypt the tokens of Bark phones ([#799](https://github.com/Hzxon-Organization/webchat/issues/799)) ([48f0f5a](https://github.com/Hzxon-Organization/webchat/commit/48f0f5a587769e9a9f93b6ba43550d4894d6764e))
* **push:** Give each device its own ring topic ([#824](https://github.com/Hzxon-Organization/webchat/issues/824)) ([f357512](https://github.com/Hzxon-Organization/webchat/commit/f357512ef343d9f664e6349913824fe9705a1af8))
* **push:** Keep each subscription to one account ([#808](https://github.com/Hzxon-Organization/webchat/issues/808)) ([4e922fc](https://github.com/Hzxon-Organization/webchat/commit/4e922fc68be8be6dd11b44521fddce315f50b312))
* **server:** Bring a late message after a sleep ([#876](https://github.com/Hzxon-Organization/webchat/issues/876)) ([7cc0a91](https://github.com/Hzxon-Organization/webchat/commit/7cc0a918d6c20787c2b6890d16296941cb2ed517))
* **server:** Bring a late message past 500 others ([#872](https://github.com/Hzxon-Organization/webchat/issues/872)) ([05d77b9](https://github.com/Hzxon-Organization/webchat/commit/05d77b93d0b91f8011121b07916d7495e6795555))
* **server:** Bring a message that commits late ([#858](https://github.com/Hzxon-Organization/webchat/issues/858)) ([fb72159](https://github.com/Hzxon-Organization/webchat/commit/fb72159039cb32a470fe4c9998e5eb1e217fc67c))
* **server:** Delete old upload counts ([#818](https://github.com/Hzxon-Organization/webchat/issues/818)) ([548f368](https://github.com/Hzxon-Organization/webchat/commit/548f368f976a8b6a7f785a9bd7cef37689dc94d3))
* **server:** Keep DATABASE_URL out of errors ([#798](https://github.com/Hzxon-Organization/webchat/issues/798)) ([cc05456](https://github.com/Hzxon-Organization/webchat/commit/cc0545698ab160ad8d28909f07e151044ab181c6))
* **server:** Keep nothing of a deleted account ([#795](https://github.com/Hzxon-Organization/webchat/issues/795)) ([ae2a596](https://github.com/Hzxon-Organization/webchat/commit/ae2a5968defb7ff4669f103f371cab48406cf1ac))
* **server:** Keep two more secrets out of dumps ([#802](https://github.com/Hzxon-Organization/webchat/issues/802)) ([3708c0f](https://github.com/Hzxon-Organization/webchat/commit/3708c0f7d2f16a2364ae7a8c77b621bf5706a420))
* **server:** Let no browser cache API answers ([#816](https://github.com/Hzxon-Organization/webchat/issues/816)) ([831db80](https://github.com/Hzxon-Organization/webchat/commit/831db80be1a84fb96e5453777d8ca9b37a9a9b50))
* **server:** Limit key backup tries per name ([#809](https://github.com/Hzxon-Organization/webchat/issues/809)) ([80a50e0](https://github.com/Hzxon-Organization/webchat/commit/80a50e0b09dacac133826a87febd8382cb540d8e))
* **server:** Limit sign-ins per network and name ([#797](https://github.com/Hzxon-Organization/webchat/issues/797)) ([7a77db8](https://github.com/Hzxon-Organization/webchat/commit/7a77db811e4f88078f3dde096c3b1270ab972fde))
* **server:** Revoke each GitHub token it drops ([#822](https://github.com/Hzxon-Organization/webchat/issues/822)) ([c2b3130](https://github.com/Hzxon-Organization/webchat/commit/c2b3130e92dfd6b2b3eb17bcf864908bdc181324))
* **server:** Revoke the grant a deletion removes ([#804](https://github.com/Hzxon-Organization/webchat/issues/804)) ([94035cc](https://github.com/Hzxon-Organization/webchat/commit/94035ccd6dbc920017fa281c838e75eb9b167c02))
* **server:** Set the known mark only at sign-in ([#820](https://github.com/Hzxon-Organization/webchat/issues/820)) ([7b4cf81](https://github.com/Hzxon-Organization/webchat/commit/7b4cf8199ecd6b4af8506d2f509bf29f6b56577f))


### Performance Improvements

* **client:** Draw the chat list in six type pairs ([#831](https://github.com/Hzxon-Organization/webchat/issues/831)) ([4a7e164](https://github.com/Hzxon-Organization/webchat/commit/4a7e164dcb316f0754940b16eece9944ec647fe2))
* **client:** Rest the audio context in browsers ([#782](https://github.com/Hzxon-Organization/webchat/issues/782)) ([640bd96](https://github.com/Hzxon-Organization/webchat/commit/640bd9688c4609b062db6bb0aa280578085b0366))

## [0.35.20](https://github.com/Hzxon-Organization/webchat/compare/v0.35.19...v0.35.20) (2026-12-25)


### Features

* **agent:** Name WebChat to Claude Code ([#772](https://github.com/Hzxon-Organization/webchat/issues/772)) ([c2b8df0](https://github.com/Hzxon-Organization/webchat/commit/c2b8df0d18247436774af45c20da2652b18acfde))
* Let a bot look up one team's board ([#767](https://github.com/Hzxon-Organization/webchat/issues/767)) ([09b2496](https://github.com/Hzxon-Organization/webchat/commit/09b2496841253428f0f5555d9dc1f9201a290a2d))
* View sent images full screen with zoom and download ([#771](https://github.com/Hzxon-Organization/webchat/issues/771)) ([e9d8db0](https://github.com/Hzxon-Organization/webchat/commit/e9d8db0e7d8796c286ffd7205adadb0ceac5f98e))


### Bug Fixes

* **chat:** Catch a start the server refuses ([#769](https://github.com/Hzxon-Organization/webchat/issues/769)) ([ea24b17](https://github.com/Hzxon-Organization/webchat/commit/ea24b17a88173907f158c90a16da1cc2a227a385))

## [0.35.19](https://github.com/Hzxon-Organization/webchat/compare/v0.35.18...v0.35.19) (2026-12-25)


### Bug Fixes

* **agent:** Keep slash commands at prompt start ([#765](https://github.com/Hzxon-Organization/webchat/issues/765)) ([d60292a](https://github.com/Hzxon-Organization/webchat/commit/d60292af60c3da827f94093c65d883ed6b9886d3))

## [0.35.18](https://github.com/Hzxon-Organization/webchat/compare/v0.35.17...v0.35.18) (2026-12-25)


### Features

* Make bots personal only ([#763](https://github.com/Hzxon-Organization/webchat/issues/763)) ([2345cc7](https://github.com/Hzxon-Organization/webchat/commit/2345cc7c29a36afdba3d3e0898df17efde452d03))

## [0.35.17](https://github.com/Hzxon-Organization/webchat/compare/v0.35.16...v0.35.17) (2026-12-25)


### Features

* Pick harness, model and effort per bot ([#747](https://github.com/Hzxon-Organization/webchat/issues/747)) ([a5da364](https://github.com/Hzxon-Organization/webchat/commit/a5da364e76506cb72ac009def46b9a4077da092b))


### Bug Fixes

* **agent:** Keep teammates' words off a subscription ([#761](https://github.com/Hzxon-Organization/webchat/issues/761)) ([dbb31a9](https://github.com/Hzxon-Organization/webchat/commit/dbb31a9c3a1c665bb64f3621d8372db87ad9946b))
* Check the signature before an urgent ring ([#755](https://github.com/Hzxon-Organization/webchat/issues/755)) ([d77a133](https://github.com/Hzxon-Organization/webchat/commit/d77a1332ae9bbe63358fedc4eb8b081c8d33fa5a))
* **github:** Report comment-only reviews ([#753](https://github.com/Hzxon-Organization/webchat/issues/753)) ([4ff82b7](https://github.com/Hzxon-Organization/webchat/commit/4ff82b71d17d85e067bf8aaf3d7f4e4cd87d360d))
* Make a new key only when someone left ([#759](https://github.com/Hzxon-Organization/webchat/issues/759)) ([5e482e5](https://github.com/Hzxon-Organization/webchat/commit/5e482e50da2d36f7768e4a3d5a2de694d1d23ff7))
* Remove Enter to send hint from message boxes ([#746](https://github.com/Hzxon-Organization/webchat/issues/746)) ([ed53b39](https://github.com/Hzxon-Organization/webchat/commit/ed53b392781909f607bf85229f466c30d7d76b42))
* **server:** Write nothing for a deleted account ([#757](https://github.com/Hzxon-Organization/webchat/issues/757)) ([87404c6](https://github.com/Hzxon-Organization/webchat/commit/87404c6b0d1c07612542a890413ee0bef3f287f8))

## [0.35.16](https://github.com/Hzxon-Organization/webchat/compare/v0.35.15...v0.35.16) (2026-12-25)


### Features

* **agents:** Answer Claude's own questions ([#701](https://github.com/Hzxon-Organization/webchat/issues/701)) ([ef93fcc](https://github.com/Hzxon-Organization/webchat/commit/ef93fcc89f3ff9cdc613546ab24c896f04f6e13f))
* **agents:** Let Antigravity ask mid-turn ([#716](https://github.com/Hzxon-Organization/webchat/issues/716)) ([69590f4](https://github.com/Hzxon-Organization/webchat/commit/69590f490f2e4838da637e4a37d0581f5e31d8dc))
* **agents:** Send the owner images mid-turn ([#714](https://github.com/Hzxon-Organization/webchat/issues/714)) ([bd14291](https://github.com/Hzxon-Organization/webchat/commit/bd1429149191a5066f7027621b7a619b233cc277))
* **chat:** Launch at once and deliver sooner ([#719](https://github.com/Hzxon-Organization/webchat/issues/719)) ([dc18381](https://github.com/Hzxon-Organization/webchat/commit/dc18381fb378bb8efcf21430ced89796bef3aa17))
* **e2ee:** Add harness, model, effort to BotDTO ([#743](https://github.com/Hzxon-Organization/webchat/issues/743)) ([e3d6aac](https://github.com/Hzxon-Organization/webchat/commit/e3d6aac31005aeefd7d8cd55ad086012a1fcdc26))


### Bug Fixes

* **agents:** End what a session left running ([#721](https://github.com/Hzxon-Organization/webchat/issues/721)) ([bfc1d8e](https://github.com/Hzxon-Organization/webchat/commit/bfc1d8e7f1aea24fd77d050e4030822ee704019a))
* **agents:** Keep a chat answer with no form ([#713](https://github.com/Hzxon-Organization/webchat/issues/713)) ([1bd32f2](https://github.com/Hzxon-Organization/webchat/commit/1bd32f2a57b284d45f7d29e8fbfedfcab1c900ba))
* **agents:** Keep a folder made during a clone ([#736](https://github.com/Hzxon-Organization/webchat/issues/736)) ([562887b](https://github.com/Hzxon-Organization/webchat/commit/562887bc17f700bfd807eb64af7fe4da61ac73a8))
* **agents:** Keep a session cut in its first turn ([#697](https://github.com/Hzxon-Organization/webchat/issues/697)) ([2e5e21d](https://github.com/Hzxon-Organization/webchat/commit/2e5e21d246913f0f39db7acb701d985996b65ed3))
* **agents:** Keep background tasks on Stop ([#698](https://github.com/Hzxon-Organization/webchat/issues/698)) ([8388345](https://github.com/Hzxon-Organization/webchat/commit/8388345ce7a5ec2a2ab4c7e0e089b8cb04f1fd43))
* **agents:** Keep subagents apart from the session ([#695](https://github.com/Hzxon-Organization/webchat/issues/695)) ([88fab03](https://github.com/Hzxon-Organization/webchat/commit/88fab033eb153ece42134724955f616d72322615))
* **agents:** Keep the pairing code out of ps ([#738](https://github.com/Hzxon-Organization/webchat/issues/738)) ([0bd7173](https://github.com/Hzxon-Organization/webchat/commit/0bd71736608056c97b7a0c37d2114274945ba15c))
* **agents:** List a paused run as waiting ([#712](https://github.com/Hzxon-Organization/webchat/issues/712)) ([cfd5907](https://github.com/Hzxon-Organization/webchat/commit/cfd59077297e7f85a8ab888470d548cf97b99ae2))
* **agents:** Load saved agent chats from device ([#699](https://github.com/Hzxon-Organization/webchat/issues/699)) ([60412f7](https://github.com/Hzxon-Organization/webchat/commit/60412f77d0e70fe5a75b691ef1c31ce0338bb090))
* **agents:** Read a message once, test on a local Postgres ([#723](https://github.com/Hzxon-Organization/webchat/issues/723)) ([762c89f](https://github.com/Hzxon-Organization/webchat/commit/762c89f27d1c23f141f94393987af23bc9056938))
* **agents:** Remind a run whose form is wrong ([#708](https://github.com/Hzxon-Organization/webchat/issues/708)) ([c770907](https://github.com/Hzxon-Organization/webchat/commit/c7709071f6e6b259fcf8fd51bd02ea18b18f2de9))
* **agents:** Resume full history on retry click ([#702](https://github.com/Hzxon-Organization/webchat/issues/702)) ([0446b10](https://github.com/Hzxon-Organization/webchat/commit/0446b100517c962251486fb4fd14df43184ea4d6))
* **agents:** Say what runs on after Stop ([#705](https://github.com/Hzxon-Organization/webchat/issues/705)) ([e6f32c0](https://github.com/Hzxon-Organization/webchat/commit/e6f32c0c2c01bfc0c1d87569cd458025139486ca))
* **agents:** Send the answer before what follows ([#727](https://github.com/Hzxon-Organization/webchat/issues/727)) ([fe602c2](https://github.com/Hzxon-Organization/webchat/commit/fe602c20c4d94a25db956f3524b7927c9b92d9b0))
* **agents:** Show a plan as text, go on in Auto ([#700](https://github.com/Hzxon-Organization/webchat/issues/700)) ([6a5b20c](https://github.com/Hzxon-Organization/webchat/commit/6a5b20c149ea318b62bfdfa3bdfa70dc66821a7f))
* **agents:** Show what Codex runs as steps ([#739](https://github.com/Hzxon-Organization/webchat/issues/739)) ([7a839fa](https://github.com/Hzxon-Organization/webchat/commit/7a839fa9c6c726a3a808a4ed7c21152ded9a22f4))
* **agents:** Show what Codex's MCP servers ask ([#742](https://github.com/Hzxon-Organization/webchat/issues/742)) ([25a1ab7](https://github.com/Hzxon-Organization/webchat/commit/25a1ab7648e58758d60b4e90246e07e67f3e34bb))
* **agents:** Stop a Codex that hangs at its start ([#731](https://github.com/Hzxon-Organization/webchat/issues/731)) ([f6e9596](https://github.com/Hzxon-Organization/webchat/commit/f6e9596f0a2585541685be89e53c7ace716e7c43))
* **auth:** Refuse a deleted account's session ([#735](https://github.com/Hzxon-Organization/webchat/issues/735)) ([c926f5b](https://github.com/Hzxon-Organization/webchat/commit/c926f5b25a3e5087a338cc098bd4bd61451d77ce))
* **board:** Check a draft's section id ([#737](https://github.com/Hzxon-Organization/webchat/issues/737)) ([c6566aa](https://github.com/Hzxon-Organization/webchat/commit/c6566aa7274539cc8dbe150868160548d9d33fd5))
* **claim:** Count claims, not mentions ([#725](https://github.com/Hzxon-Organization/webchat/issues/725)) ([cf72b87](https://github.com/Hzxon-Organization/webchat/commit/cf72b874390d6e39d28cface0889fd9bfe0060c5))
* **db:** Honor sslmode=verify-full in DATABASE_URL ([#740](https://github.com/Hzxon-Organization/webchat/issues/740)) ([28093f4](https://github.com/Hzxon-Organization/webchat/commit/28093f42badcb39017fcebd02c311dbac8a0c922))
* **e2ee:** Refuse a member the server adds ([#729](https://github.com/Hzxon-Organization/webchat/issues/729)) ([5800921](https://github.com/Hzxon-Organization/webchat/commit/58009212237e57047d64ea51f001fbf6372fb174))
* **files:** Refuse an upload whose file is gone ([#728](https://github.com/Hzxon-Organization/webchat/issues/728)) ([4158d62](https://github.com/Hzxon-Organization/webchat/commit/4158d62b6fee99da353f7003449f976ae9a554a3))
* **github:** Link only repositories you manage ([#734](https://github.com/Hzxon-Organization/webchat/issues/734)) ([c41ecab](https://github.com/Hzxon-Organization/webchat/commit/c41ecabef9a5a21b778be3c6e04d48ea1aa3e832))
* **markdown:** Stop crafted text freezing the page ([#730](https://github.com/Hzxon-Organization/webchat/issues/730)) ([139513a](https://github.com/Hzxon-Organization/webchat/commit/139513ab84280ee1de0be7062c2b2583d80619cb))
* **push:** Guard push keys and notification links ([#745](https://github.com/Hzxon-Organization/webchat/issues/745)) ([80a14aa](https://github.com/Hzxon-Organization/webchat/commit/80a14aa71f093ddba7d17873bf3621ff079e4585))
* Ring only for signed urgent messages ([#744](https://github.com/Hzxon-Organization/webchat/issues/744)) ([7915ba4](https://github.com/Hzxon-Organization/webchat/commit/7915ba4af6e0fe292e66d153249ba653a0fb61e1))

## [0.35.15](https://github.com/Hzxon-Organization/webchat/compare/v0.35.14...v0.35.15) (2026-12-24)


### Bug Fixes

* **agents:** Ignore two fingers on a session row ([#677](https://github.com/Hzxon-Organization/webchat/issues/677)) ([fc22e1b](https://github.com/Hzxon-Organization/webchat/commit/fc22e1b6c47d91bf0191de5cbeede584387f2776))
* **agents:** Keep Antigravity's models on restart ([#679](https://github.com/Hzxon-Organization/webchat/issues/679)) ([26c23e8](https://github.com/Hzxon-Organization/webchat/commit/26c23e8ecffce93c09a6b259d7e1ae13a392904a))
* **agents:** Let a stuck card run settle ([#673](https://github.com/Hzxon-Organization/webchat/issues/673)) ([06a4bfa](https://github.com/Hzxon-Organization/webchat/commit/06a4bfaf71a470dfd25a9bcf074481fea0d091a5))
* **agents:** Let doctor skip the model lists ([#690](https://github.com/Hzxon-Organization/webchat/issues/690)) ([0df148e](https://github.com/Hzxon-Organization/webchat/commit/0df148ec3cb6f7d895eed42fa3c56873cc468356))
* **agents:** List Antigravity's models up front ([#685](https://github.com/Hzxon-Organization/webchat/issues/685)) ([caf6500](https://github.com/Hzxon-Organization/webchat/commit/caf6500881db3e93e6c7628667bc583a119c1b02))
* **agents:** Send new thinking levels to the picker ([#686](https://github.com/Hzxon-Organization/webchat/issues/686)) ([c3870ff](https://github.com/Hzxon-Organization/webchat/commit/c3870ff63b7aef1679b4b6514d4dfa769f67d347))
* **agents:** Warn only about files a turn changed ([#688](https://github.com/Hzxon-Organization/webchat/issues/688)) ([390ed7e](https://github.com/Hzxon-Organization/webchat/commit/390ed7ed0616b7d44ef0de7b935b2e646ef7e689))
* **client:** Block page zoom on touch screens ([#676](https://github.com/Hzxon-Organization/webchat/issues/676)) ([15e76bd](https://github.com/Hzxon-Organization/webchat/commit/15e76bd15b59ee7dcdcff752334106742ec2ed3e))
* **client:** Space agent status lines evenly ([#693](https://github.com/Hzxon-Organization/webchat/issues/693)) ([9c49449](https://github.com/Hzxon-Organization/webchat/commit/9c49449b8775ca1b2dbd8dce7c962e567e626161))
* Keep agents and Land to what was approved ([#680](https://github.com/Hzxon-Organization/webchat/issues/680)) ([717c512](https://github.com/Hzxon-Organization/webchat/commit/717c5121eb27644f9975734c6ece5220feeb4bfd))

## [0.35.14](https://github.com/Hzxon-Organization/webchat/compare/v0.35.13...v0.35.14) (2026-12-22)


### Features

* Add the Bots page ([#670](https://github.com/Hzxon-Organization/webchat/issues/670)) ([7fbefdc](https://github.com/Hzxon-Organization/webchat/commit/7fbefdc9454cfb9784c2ce3f3e792f190e06b8b4))


### Bug Fixes

* **agents:** Say what an ACP agent runs right now ([#674](https://github.com/Hzxon-Organization/webchat/issues/674)) ([c7dd81f](https://github.com/Hzxon-Organization/webchat/commit/c7dd81f5214148275157f4436d484be687a034fb))
* **agents:** Say what the agent runs right now ([#671](https://github.com/Hzxon-Organization/webchat/issues/671)) ([c98a789](https://github.com/Hzxon-Organization/webchat/commit/c98a789d8d6b713a9fc59783a031ca53e73f0b06))

## [0.35.13](https://github.com/Hzxon-Organization/webchat/compare/v0.35.12...v0.35.13) (2026-12-22)


### Features

* Discover Claude Code models and filter picker ([#655](https://github.com/Hzxon-Organization/webchat/issues/655)) ([b5ac27c](https://github.com/Hzxon-Organization/webchat/commit/b5ac27c5656cd16bfd6f6c10692bf55422287492))
* **github:** Stop posting channel cards ([#665](https://github.com/Hzxon-Organization/webchat/issues/665)) ([6324b89](https://github.com/Hzxon-Organization/webchat/commit/6324b8974664213edeaf22ac3b22aced515fae92))
* **shared:** Add hiddenModels to SetupChoice ([#653](https://github.com/Hzxon-Organization/webchat/issues/653)) ([9f5df93](https://github.com/Hzxon-Organization/webchat/commit/9f5df93d651f1aa4c86327464588198c2826e827))


### Bug Fixes

* **agent:** Keep board decisions in the repo ([#660](https://github.com/Hzxon-Organization/webchat/issues/660)) ([8342174](https://github.com/Hzxon-Organization/webchat/commit/8342174ccd544d8c4a4327327f3dfb8f7b422b96))
* **client:** Clear the sign-in page's red audits ([#652](https://github.com/Hzxon-Organization/webchat/issues/652)) ([01d9ae2](https://github.com/Hzxon-Organization/webchat/commit/01d9ae2a73ed9b987722274e279971c833211bf1))
* **client:** Format short and dated Claude IDs ([#658](https://github.com/Hzxon-Organization/webchat/issues/658)) ([2bcab5c](https://github.com/Hzxon-Organization/webchat/commit/2bcab5c0587c8a8689f276bbde0a3616ff217aef))
* **client:** Keep the reaction tray in view ([#662](https://github.com/Hzxon-Organization/webchat/issues/662)) ([2693aba](https://github.com/Hzxon-Organization/webchat/commit/2693abab5196c87a8803bbb6200a0117efae602d))
* **client:** Slim the PR transit line ([#668](https://github.com/Hzxon-Organization/webchat/issues/668)) ([041bdb4](https://github.com/Hzxon-Organization/webchat/commit/041bdb4aace8110cb9cf85d79ff91bd5b93c18a1))
* **client:** Widen the tray on short messages ([#664](https://github.com/Hzxon-Organization/webchat/issues/664)) ([5ecaae9](https://github.com/Hzxon-Organization/webchat/commit/5ecaae9a5098a081dce7b8f0c30980a50e77cc2f))
* **github:** Show every pull request on the board ([#666](https://github.com/Hzxon-Organization/webchat/issues/666)) ([5185b48](https://github.com/Hzxon-Organization/webchat/commit/5185b482a67be642499fb4157431f63f5808569b))
* Hide efforts for models without any ([#657](https://github.com/Hzxon-Organization/webchat/issues/657)) ([3cca5ec](https://github.com/Hzxon-Organization/webchat/commit/3cca5ec686627b48b7d1cab429725cefe9565066))


### Performance Improvements

* **client:** Cut the time chats and agents take ([#651](https://github.com/Hzxon-Organization/webchat/issues/651)) ([a1d7b52](https://github.com/Hzxon-Organization/webchat/commit/a1d7b52247eebd813c722eedb77a81ac39b802c1))
* **client:** Run the page on Preact ([#661](https://github.com/Hzxon-Organization/webchat/issues/661)) ([18eaf68](https://github.com/Hzxon-Organization/webchat/commit/18eaf68995f0a8f6571736e96e0b2c2f1dbac4e2))

## [0.35.12](https://github.com/Hzxon-Organization/webchat/compare/v0.35.11...v0.35.12) (2026-12-21)


### Features

* **agents:** Fold Done and Working and keep each fold ([#638](https://github.com/Hzxon-Organization/webchat/issues/638)) ([62ca9d5](https://github.com/Hzxon-Organization/webchat/commit/62ca9d51c457e9229d813072edd876e89ddd2adf))
* **agents:** Show up to four sessions at once ([#635](https://github.com/Hzxon-Organization/webchat/issues/635)) ([b8ca250](https://github.com/Hzxon-Organization/webchat/commit/b8ca2506d31f61dee25f68f500ba310adb1cf37a))
* **client:** Add a jump-to-newest button to chat and agent threads ([#643](https://github.com/Hzxon-Organization/webchat/issues/643)) ([6c464ca](https://github.com/Hzxon-Organization/webchat/commit/6c464ca43d2a8a6a0385379a4dc5faccf46675e7))
* **client:** Focus the message box on "/" ([#646](https://github.com/Hzxon-Organization/webchat/issues/646)) ([0ee22b2](https://github.com/Hzxon-Organization/webchat/commit/0ee22b2a0830b5f454494dd76f5d2383a0c88a97))
* **composer:** Send on Enter, not on a phone ([#645](https://github.com/Hzxon-Organization/webchat/issues/645)) ([a700581](https://github.com/Hzxon-Organization/webchat/commit/a700581f492d32259ad8ce0bda04e48686753387))
* **composer:** Send on Shift+Enter, not on a phone ([#639](https://github.com/Hzxon-Organization/webchat/issues/639)) ([97be746](https://github.com/Hzxon-Organization/webchat/commit/97be746536225fae7a60adace3c9e79670ee631d))


### Bug Fixes

* **agent:** Harden ACP adapter lifecycle and IPC ([#648](https://github.com/Hzxon-Organization/webchat/issues/648)) ([5562f63](https://github.com/Hzxon-Organization/webchat/commit/5562f63e74a6853082a1c534d01bc7929b267608))
* **agents:** Hide the team name in a phone's header ([#640](https://github.com/Hzxon-Organization/webchat/issues/640)) ([98d6282](https://github.com/Hzxon-Organization/webchat/commit/98d6282485bddac574d98f632d2dcc74e7700e26))
* **agents:** Send on Shift+Enter with a list open ([#642](https://github.com/Hzxon-Organization/webchat/issues/642)) ([77b183a](https://github.com/Hzxon-Organization/webchat/commit/77b183a96de03df5b35b7b27cd8b491a192c00bf))
* **agents:** Show an overlap wait and its choice ([#644](https://github.com/Hzxon-Organization/webchat/issues/644)) ([20b4d38](https://github.com/Hzxon-Organization/webchat/commit/20b4d385207aea4ec5f25921b92f12a734c103b5))
* **agents:** Space out answers and their headings ([#636](https://github.com/Hzxon-Organization/webchat/issues/636)) ([54efcaa](https://github.com/Hzxon-Organization/webchat/commit/54efcaab2ce7fb07c98f344c703ee4f1370ddc5b))
* **client:** Center the jump-to-newest button ([#647](https://github.com/Hzxon-Organization/webchat/issues/647)) ([247dedb](https://github.com/Hzxon-Organization/webchat/commit/247dedb4b77d6a5ab9c15989b710d9c49b65469b))
* **client:** Tighten the question card on a phone ([#641](https://github.com/Hzxon-Organization/webchat/issues/641)) ([0d5662c](https://github.com/Hzxon-Organization/webchat/commit/0d5662ca129313123b7fa1f7fa1d03f8a9fc0d7d))
* Stop missed reviews and five other bugs ([#650](https://github.com/Hzxon-Organization/webchat/issues/650)) ([fba4142](https://github.com/Hzxon-Organization/webchat/commit/fba414239a5b698ade1820b24eb512ccdce273f8))

## [0.35.11](https://github.com/Hzxon-Organization/webchat/compare/v0.35.10...v0.35.11) (2026-12-20)


### Features

* **agents:** Mark ready or merge on the owner's words ([#633](https://github.com/Hzxon-Organization/webchat/issues/633)) ([8da9be8](https://github.com/Hzxon-Organization/webchat/commit/8da9be8c9ec25f583cabbab7855c0d7e68f3d896))
* **agents:** Restack a stacked draft when its parent lands ([#632](https://github.com/Hzxon-Organization/webchat/issues/632)) ([f276814](https://github.com/Hzxon-Organization/webchat/commit/f2768140b0f89f82f1831747dc3edb470e03edc8))
* **agents:** Stack a plain overlap by itself ([#628](https://github.com/Hzxon-Organization/webchat/issues/628)) ([7653d19](https://github.com/Hzxon-Organization/webchat/commit/7653d19241e5a4d54985cc66857267d04e14699c))


### Bug Fixes

* **agents:** Keep Done rows tall on a phone ([#629](https://github.com/Hzxon-Organization/webchat/issues/629)) ([917f560](https://github.com/Hzxon-Organization/webchat/commit/917f560360cf31d1cad008c1920447c1730795c0))
* **agents:** Set a run's card drafts apart ([#631](https://github.com/Hzxon-Organization/webchat/issues/631)) ([d93334c](https://github.com/Hzxon-Organization/webchat/commit/d93334c21a538d745487c51645816690a3c47a19))
* **agents:** Shorten the box's words for a phone ([#627](https://github.com/Hzxon-Organization/webchat/issues/627)) ([5d3d6b0](https://github.com/Hzxon-Organization/webchat/commit/5d3d6b02530702aeb0740f63e7832f44d84e64af))
* **client:** Let the device draw its status bar ([#634](https://github.com/Hzxon-Organization/webchat/issues/634)) ([f9ef031](https://github.com/Hzxon-Organization/webchat/commit/f9ef031e86d15408ddcde2102ccf6fe6af3e8d41))

## [0.35.10](https://github.com/Hzxon-Organization/webchat/compare/v0.35.9...v0.35.10) (2026-12-19)


### Features

* **agents:** List Done first with waiting sessions ([#613](https://github.com/Hzxon-Organization/webchat/issues/613)) ([7995952](https://github.com/Hzxon-Organization/webchat/commit/7995952d920603c70d56ad1bad9a6703a783622e))
* **agents:** Offer Stop while background tasks run ([#619](https://github.com/Hzxon-Organization/webchat/issues/619)) ([a5d2ec1](https://github.com/Hzxon-Organization/webchat/commit/a5d2ec144ec81595358dc341383309c5a00e43b0))
* **agents:** Settle sessions from the sidebar ([#625](https://github.com/Hzxon-Organization/webchat/issues/625)) ([c1c148b](https://github.com/Hzxon-Organization/webchat/commit/c1c148b39cf4938186f4d05caf6695f3f9b7b129))
* **agents:** Show background tasks and the draft's watch ([#616](https://github.com/Hzxon-Organization/webchat/issues/616)) ([24b6149](https://github.com/Hzxon-Organization/webchat/commit/24b6149a8ce75ea2a3a1ed21e7e14acf74be6dc6))
* **agents:** Show edits and diff blocks as diffs ([#620](https://github.com/Hzxon-Organization/webchat/issues/620)) ([4625726](https://github.com/Hzxon-Organization/webchat/commit/46257262fbd1830cdf262fc0981eb479732fabd0))
* **agents:** Show that the agent watches a draft ([#626](https://github.com/Hzxon-Organization/webchat/issues/626)) ([5b8a757](https://github.com/Hzxon-Organization/webchat/commit/5b8a757f4c0e6efaafafc20531eb07029fee2c61))
* **desktop:** Open full width behind an ASCII splash ([#618](https://github.com/Hzxon-Organization/webchat/issues/618)) ([ac32270](https://github.com/Hzxon-Organization/webchat/commit/ac322708e74e1604657a89d1e7c1725a253aeabc))
* **ui:** Add Settings with appearance options ([#617](https://github.com/Hzxon-Organization/webchat/issues/617)) ([49100d4](https://github.com/Hzxon-Organization/webchat/commit/49100d4c341fbf785af7baf3b6414dac3c1db931))
* **ui:** Replace the logo with the brush W visor ([#621](https://github.com/Hzxon-Organization/webchat/issues/621)) ([e2c510d](https://github.com/Hzxon-Organization/webchat/commit/e2c510d81ae2c70d44fda0721ae4d28fc084d2c0))


### Bug Fixes

* **agents:** Ask only when a choice blocks the reply ([#623](https://github.com/Hzxon-Organization/webchat/issues/623)) ([b623e24](https://github.com/Hzxon-Organization/webchat/commit/b623e24b1032e3c34cdaeb23ed6dc37f1748ee12))
* **agents:** Keep model picker above keyboard ([#612](https://github.com/Hzxon-Organization/webchat/issues/612)) ([8c0c51b](https://github.com/Hzxon-Organization/webchat/commit/8c0c51b412e56395e6277f079899a9d0644c1e13))
* **agents:** Stop alerts scrolling the thread ([#622](https://github.com/Hzxon-Organization/webchat/issues/622)) ([20d3707](https://github.com/Hzxon-Organization/webchat/commit/20d370779dbf47db4193d623868e0049cd35fff4))
* **ui:** Hide the phone tab bar while typing ([#624](https://github.com/Hzxon-Organization/webchat/issues/624)) ([8c74e65](https://github.com/Hzxon-Organization/webchat/commit/8c74e65b0cd4e164e9aebcda0894993a5b0b82af))
* **ui:** Warm the success green to fit the palette ([#615](https://github.com/Hzxon-Organization/webchat/issues/615)) ([c76faef](https://github.com/Hzxon-Organization/webchat/commit/c76faef2560ff0b966b99366b1b903b9981d54d9))

## [0.35.9](https://github.com/Hzxon-Organization/webchat/compare/v0.35.8...v0.35.9) (2026-12-19)


### Features

* **agents:** Give each session a short code ([#610](https://github.com/Hzxon-Organization/webchat/issues/610)) ([0e9b114](https://github.com/Hzxon-Organization/webchat/commit/0e9b1143fd1f4acb779a71ab34f2a7433ba80a40))
* **agents:** Show answers once in a calmer pane ([#603](https://github.com/Hzxon-Organization/webchat/issues/603)) ([b12fdd2](https://github.com/Hzxon-Organization/webchat/commit/b12fdd2805bc48fb88bcdb91a7ce4c3d44affa54))
* **agents:** Stream steps in a calmer agents pane ([#611](https://github.com/Hzxon-Organization/webchat/issues/611)) ([2eda77d](https://github.com/Hzxon-Organization/webchat/commit/2eda77d687bb7b9f73e4247f4d2bd4867956741c))
* **board:** Let a card name what it changes ([#595](https://github.com/Hzxon-Organization/webchat/issues/595)) ([f9fb2fd](https://github.com/Hzxon-Organization/webchat/commit/f9fb2fdabd91efd0f919e5618cc5a2cc17c76040))
* **board:** Offer one step at a time in a card ([#605](https://github.com/Hzxon-Organization/webchat/issues/605)) ([ec5e004](https://github.com/Hzxon-Organization/webchat/commit/ec5e004b5ee8f4cb60e3be0d10931407cced7bd1))
* **chat:** Show each place in the chat pane once ([#607](https://github.com/Hzxon-Organization/webchat/issues/607)) ([161f57f](https://github.com/Hzxon-Organization/webchat/commit/161f57f4f1b52bbea2f9d22a930a3ab6a8447874))
* **desktop:** Drag, reopen and overflow tabs ([#602](https://github.com/Hzxon-Organization/webchat/issues/602)) ([251db1a](https://github.com/Hzxon-Organization/webchat/commit/251db1a1cdeaeb2286915ca56fa2ace0559226fd))
* **desktop:** Open a tab from a launcher bar ([#601](https://github.com/Hzxon-Organization/webchat/issues/601)) ([918ea9b](https://github.com/Hzxon-Organization/webchat/commit/918ea9bfce92f963f2de2d33a06310f9873da765))
* **desktop:** Open teams and sessions in tabs ([#598](https://github.com/Hzxon-Organization/webchat/issues/598)) ([b6c2c6c](https://github.com/Hzxon-Organization/webchat/commit/b6c2c6c0846295202c2f23d402eb0816c4414d3e))
* **desktop:** Start a session from the launcher ([#609](https://github.com/Hzxon-Organization/webchat/issues/609)) ([f8b3ee3](https://github.com/Hzxon-Organization/webchat/commit/f8b3ee3aa933f96fa19335bd0c2c2df189e0491f))
* **github:** Show pull requests as a transit map ([#599](https://github.com/Hzxon-Organization/webchat/issues/599)) ([8479339](https://github.com/Hzxon-Organization/webchat/commit/8479339c9aabdf1e118d582bae004e44dd84e7fb))
* **projects:** Open board and pull requests by key ([#608](https://github.com/Hzxon-Organization/webchat/issues/608)) ([d460e3b](https://github.com/Hzxon-Organization/webchat/commit/d460e3bfd4486c004f591e784d2d352bea696bd8))


### Bug Fixes

* **board:** Hide a check summary the form outgrew ([#597](https://github.com/Hzxon-Organization/webchat/issues/597)) ([a47fdc4](https://github.com/Hzxon-Organization/webchat/commit/a47fdc474a254f411cef2a72b0cfd11de012ced4))
* **desktop:** Override semver to 7.8.6 for ReDoS ([#604](https://github.com/Hzxon-Organization/webchat/issues/604)) ([20af3b8](https://github.com/Hzxon-Organization/webchat/commit/20af3b83add4c83d2bf0d18cfe68d2fccb1d7353))
* **github:** Drop words the transit map repeats ([#606](https://github.com/Hzxon-Organization/webchat/issues/606)) ([5a214ba](https://github.com/Hzxon-Organization/webchat/commit/5a214baf08d4db12abb3deb2a956a97e770c3a64))

## [0.35.8](https://github.com/Hzxon-Organization/webchat/compare/v0.35.7...v0.35.8) (2026-12-18)


### Bug Fixes

* **agents:** Let the Ask pane pick the machine ([#592](https://github.com/Hzxon-Organization/webchat/issues/592)) ([d98e1a3](https://github.com/Hzxon-Organization/webchat/commit/d98e1a36ccddaecb38f0bb95eee988de0645b49c))

## [0.35.7](https://github.com/Hzxon-Organization/webchat/compare/v0.35.6...v0.35.7) (2026-12-13)


### Features

* **agents:** Replace an agent on pairing again ([#576](https://github.com/Hzxon-Organization/webchat/issues/576)) ([212c335](https://github.com/Hzxon-Organization/webchat/commit/212c3353d5c466dd53cb71a2cde12a9f48c0c357))
* **agents:** Show the brief's card as the board does ([#580](https://github.com/Hzxon-Organization/webchat/issues/580)) ([7bdc1e5](https://github.com/Hzxon-Organization/webchat/commit/7bdc1e5701c0e20542fbb809f1edf8eea842b2a9))
* **board:** Say a card needs an agent up front ([#581](https://github.com/Hzxon-Organization/webchat/issues/581)) ([ff0480b](https://github.com/Hzxon-Organization/webchat/commit/ff0480b05a6724fe616044b69d579f8755ebfcbd))
* **github:** Land pull requests one at a time ([#587](https://github.com/Hzxon-Organization/webchat/issues/587)) ([8b8dc4a](https://github.com/Hzxon-Organization/webchat/commit/8b8dc4ac9c7eee3547d271eec709d7c18a46430f))
* **pairing:** Name the account a pairing replaces ([#575](https://github.com/Hzxon-Organization/webchat/issues/575)) ([ca20472](https://github.com/Hzxon-Organization/webchat/commit/ca20472e2ce3f0994d3acc581504f665e9cc2523))

## [0.35.6](https://github.com/Hzxon-Organization/webchat/compare/v0.35.5...v0.35.6) (2026-12-11)


### Features

* **agents:** Fold drafts, add them at one press ([#571](https://github.com/Hzxon-Organization/webchat/issues/571)) ([d437e19](https://github.com/Hzxon-Organization/webchat/commit/d437e191bf37f2e90ef85fe2eb7fc5e840708a34))

## [0.35.5](https://github.com/Hzxon-Organization/webchat/compare/v0.35.4...v0.35.5) (2026-12-11)


### Performance Improvements

* **desktop:** Give up a closed window's page ([#569](https://github.com/Hzxon-Organization/webchat/issues/569)) ([85724e6](https://github.com/Hzxon-Organization/webchat/commit/85724e6c4414cec909363857592c4dca92536e21))
* **desktop:** Ship one runtime, show page first ([#568](https://github.com/Hzxon-Organization/webchat/issues/568)) ([21f34dc](https://github.com/Hzxon-Organization/webchat/commit/21f34dce6eec1e5fd209a5d6e75292c09e0debe5))

## [0.35.4](https://github.com/Hzxon-Organization/webchat/compare/v0.35.3...v0.35.4) (2026-12-10)


### Features

* **agent:** Log usage and tell Claude its limits ([#563](https://github.com/Hzxon-Organization/webchat/issues/563)) ([bed6578](https://github.com/Hzxon-Organization/webchat/commit/bed6578565d683d396f502ce4421cf0d61f0f919))
* **agents:** Lead a board check's reply with the decision ([#559](https://github.com/Hzxon-Organization/webchat/issues/559)) ([01d346d](https://github.com/Hzxon-Organization/webchat/commit/01d346d8c880499499f5d05af59e39489552b06e))
* **agents:** Mark sentences a card change edits ([#558](https://github.com/Hzxon-Organization/webchat/issues/558)) ([c79901f](https://github.com/Hzxon-Organization/webchat/commit/c79901f0cab47c0baf40d2ee55bf3fb497487be7))


### Bug Fixes

* **agents:** Fence fix-round text, match schemas ([#565](https://github.com/Hzxon-Organization/webchat/issues/565)) ([9648fe1](https://github.com/Hzxon-Organization/webchat/commit/9648fe1e8f61c81aec81f4bc806ca2cd564979a1))
* **overlap:** Never count a change to a rule file ([#567](https://github.com/Hzxon-Organization/webchat/issues/567)) ([891f30a](https://github.com/Hzxon-Organization/webchat/commit/891f30a655ef508cd2f90e99ad391514c9e16539))

## [0.35.3](https://github.com/Hzxon-Organization/webchat/compare/v0.35.2...v0.35.3) (2026-12-08)


### Features

* **agents:** Make agent replies easy to read ([#555](https://github.com/Hzxon-Organization/webchat/issues/555)) ([b45565e](https://github.com/Hzxon-Organization/webchat/commit/b45565ef23a3e273be29285a4f1e2a0965a869fd))
* **github:** Show Draft, Ready and Merged lanes ([#552](https://github.com/Hzxon-Organization/webchat/issues/552)) ([14faeb8](https://github.com/Hzxon-Organization/webchat/commit/14faeb88d42fa517fb1e66962384d86db88662ca))


### Bug Fixes

* **agents:** Send an agent's words whole ([#554](https://github.com/Hzxon-Organization/webchat/issues/554)) ([193ea76](https://github.com/Hzxon-Organization/webchat/commit/193ea769c35ea64b314a4e1865d7408e20449949))

## [0.35.2](https://github.com/Hzxon-Organization/webchat/compare/v0.35.1...v0.35.2) (2026-12-08)


### Features

* **agents:** Ask before a card run only on doubt ([#549](https://github.com/Hzxon-Organization/webchat/issues/549)) ([a8eceb3](https://github.com/Hzxon-Organization/webchat/commit/a8eceb3f0436b9112eaaf9535f6a9331f4bc3345))
* **agents:** Keep card form replies short ([#546](https://github.com/Hzxon-Organization/webchat/issues/546)) ([3d5a5d9](https://github.com/Hzxon-Organization/webchat/commit/3d5a5d91aa9e08e18ae32fe13171fc1f2523107f))
* **agents:** Pin Settled to the sidebar bottom ([#541](https://github.com/Hzxon-Organization/webchat/issues/541)) ([7c10ce5](https://github.com/Hzxon-Organization/webchat/commit/7c10ce5edfb74e06b732ecfaed857c4cb0a88f48))
* **board:** Show a check as a verdict and its sources ([#548](https://github.com/Hzxon-Organization/webchat/issues/548)) ([0ca66f8](https://github.com/Hzxon-Organization/webchat/commit/0ca66f8467d9df97b3967ccda436a382a12f2dc4))


### Bug Fixes

* **agents:** Hide raw output in the agent pane ([#547](https://github.com/Hzxon-Organization/webchat/issues/547)) ([934fd27](https://github.com/Hzxon-Organization/webchat/commit/934fd27274ff84f11281984f3daf54dc4242111b))
* **agents:** Keep the attach button bottom-left ([#540](https://github.com/Hzxon-Organization/webchat/issues/540)) ([72deb7b](https://github.com/Hzxon-Organization/webchat/commit/72deb7b6b998e372541370be3422eab3289bd329))
* **github:** Refresh the PR board when a card arrives ([#545](https://github.com/Hzxon-Organization/webchat/issues/545)) ([c4b8717](https://github.com/Hzxon-Organization/webchat/commit/c4b87173bc11573ab22876e769c7ec4dacc1fffe))

## [0.35.1](https://github.com/Hzxon-Organization/webchat/compare/v0.35.0...v0.35.1) (2026-12-08)


### Bug Fixes

* **desktop:** Stop the title bar blanking the app ([#538](https://github.com/Hzxon-Organization/webchat/issues/538)) ([879e706](https://github.com/Hzxon-Organization/webchat/commit/879e7063d1deb6fa61416895ad5d0749d13691b7))

## [0.35.0](https://github.com/Hzxon-Organization/webchat/compare/v0.34.0...v0.35.0) (2026-12-08)


### Features

* **agents:** Scope the sidebar to one team ([#536](https://github.com/Hzxon-Organization/webchat/issues/536)) ([15a49de](https://github.com/Hzxon-Organization/webchat/commit/15a49dedf900702d6b44726ca047ddf881241930))
* **agents:** Show a session's card beside it ([#535](https://github.com/Hzxon-Organization/webchat/issues/535)) ([f1b1174](https://github.com/Hzxon-Organization/webchat/commit/f1b1174e3573890e2f7c0e5f847d50d2585dc730))


### Bug Fixes

* **agents:** Ask for the harness list once the agent is online ([#527](https://github.com/Hzxon-Organization/webchat/issues/527)) ([81cd8b9](https://github.com/Hzxon-Organization/webchat/commit/81cd8b9150946baed1bac4b3436d7f8bd6525a21))
* **agents:** Keep the mode chip while a reply runs ([#530](https://github.com/Hzxon-Organization/webchat/issues/530)) ([0c27122](https://github.com/Hzxon-Organization/webchat/commit/0c27122942c20246cafacc58dfcd2ca00bed9dfb))
* **agent:** Wait for first check-in before connected ([#532](https://github.com/Hzxon-Organization/webchat/issues/532)) ([107a092](https://github.com/Hzxon-Organization/webchat/commit/107a0922528cbc52715fabbb202d3c67399c5fde))
* **board:** Check a new card before Done ([#525](https://github.com/Hzxon-Organization/webchat/issues/525)) ([861cff4](https://github.com/Hzxon-Organization/webchat/commit/861cff45ba3137025aceadc97e2149824a9296d6))
* **board:** Remove two dead ends before a run ([#524](https://github.com/Hzxon-Organization/webchat/issues/524)) ([10a8039](https://github.com/Hzxon-Organization/webchat/commit/10a8039664e60c3e4bc4ecfabea8d31024b87c41))
* **board:** Say a check reads no code without a repository ([#528](https://github.com/Hzxon-Organization/webchat/issues/528)) ([4e61594](https://github.com/Hzxon-Organization/webchat/commit/4e61594490603e13aaabeb6b21bf25a4861544d7))
* **chat:** Fade a disabled Send like the agents' Send ([#526](https://github.com/Hzxon-Organization/webchat/issues/526)) ([5dbd1e3](https://github.com/Hzxon-Organization/webchat/commit/5dbd1e392dc2af53eb37788d573d1cdf18e2580e))
* **client:** List a project only after Create ([#533](https://github.com/Hzxon-Organization/webchat/issues/533)) ([9e6279e](https://github.com/Hzxon-Organization/webchat/commit/9e6279e0a1106f5a2263aec5c88a6242433c7908))
* **desktop:** Name the open session in the title bar ([#529](https://github.com/Hzxon-Organization/webchat/issues/529)) ([c9b3570](https://github.com/Hzxon-Organization/webchat/commit/c9b35700dddec4107d76ca0b1c4cae3e9e02fdef))

## [0.34.0](https://github.com/Hzxon-Organization/webchat/compare/v0.33.0...v0.34.0) (2026-12-08)


### Features

* **board:** Show one next step in the card pane ([#521](https://github.com/Hzxon-Organization/webchat/issues/521)) ([c6e807c](https://github.com/Hzxon-Organization/webchat/commit/c6e807ceb585a112af8f530fe7993f4698ac40c2))

## [0.33.0](https://github.com/Hzxon-Organization/webchat/compare/v0.32.0...v0.33.0) (2026-12-08)


### Features

* **agent:** Show a card run's steps, not one line ([#516](https://github.com/Hzxon-Organization/webchat/issues/516)) ([6bb80eb](https://github.com/Hzxon-Organization/webchat/commit/6bb80eb034fa3f9ce31b413e410f372aea2aac5d))
* **runs:** Say in a run request that the page shows steps ([#515](https://github.com/Hzxon-Organization/webchat/issues/515)) ([f23545b](https://github.com/Hzxon-Organization/webchat/commit/f23545b3dab3b0b8be37c5699de1700deadc82a9))


### Bug Fixes

* **agent:** Answer an owner's round that commits nothing ([#520](https://github.com/Hzxon-Organization/webchat/issues/520)) ([380302a](https://github.com/Hzxon-Organization/webchat/commit/380302a055c976931e16d2b41dd9bb7a164aba6f))
* **agent:** Cut a long plan at a whole line ([#518](https://github.com/Hzxon-Organization/webchat/issues/518)) ([bec483f](https://github.com/Hzxon-Organization/webchat/commit/bec483f4d45924c003c7e6a1f05656d51164ffd2))
* **agents:** Number each draft in an answer apart ([#514](https://github.com/Hzxon-Organization/webchat/issues/514)) ([50d1e30](https://github.com/Hzxon-Organization/webchat/commit/50d1e3026264ac5df90282881ec10987263a6e01))

## [0.32.0](https://github.com/Hzxon-Organization/webchat/compare/v0.31.0...v0.32.0) (2026-12-07)


### Features

* **agent:** Add a test set for the board check ([#487](https://github.com/Hzxon-Organization/webchat/issues/487)) ([4f49afc](https://github.com/Hzxon-Organization/webchat/commit/4f49afcb46a47b0f9b58000d4ff54767801122fe))
* **agent:** Hold group answers for later ([#500](https://github.com/Hzxon-Organization/webchat/issues/500)) ([6667d3c](https://github.com/Hzxon-Organization/webchat/commit/6667d3c496828239782d9193d3d62f586498fef3))
* **agent:** Hold terminal sessions for later ([#504](https://github.com/Hzxon-Organization/webchat/issues/504)) ([e48c733](https://github.com/Hzxon-Organization/webchat/commit/e48c73313ec94863ea6d51827b9426a6b8e5efdf))
* **agent:** Search main once per topic while talking ([#501](https://github.com/Hzxon-Organization/webchat/issues/501)) ([f2e772f](https://github.com/Hzxon-Organization/webchat/commit/f2e772fa65b9bf9fa9b8053c2216d33670ad0ba5))
* **agent:** Warn of an overlap during the talk ([#485](https://github.com/Hzxon-Organization/webchat/issues/485)) ([a059014](https://github.com/Hzxon-Organization/webchat/commit/a0590148be7c94263186863566dcf61d992bce3a))


### Bug Fixes

* **agent:** Count renamed files in the overlap gate ([#510](https://github.com/Hzxon-Organization/webchat/issues/510)) ([c81c53f](https://github.com/Hzxon-Organization/webchat/commit/c81c53f2cdaf7ee4eacd5197ef5e74d7b68c9c6a))
* **agent:** Let only the owner reach the agent's pipe ([#507](https://github.com/Hzxon-Organization/webchat/issues/507)) ([f230988](https://github.com/Hzxon-Organization/webchat/commit/f2309885346b2e53adcf9b97d30cac680531654b))
* **agent:** Remove eval adapter files after a run ([#488](https://github.com/Hzxon-Organization/webchat/issues/488)) ([ec3486e](https://github.com/Hzxon-Organization/webchat/commit/ec3486e0353f6724ac7a4ea3ffd67253dbd08171))
* **agent:** Reopen the card of a reverted run ([#513](https://github.com/Hzxon-Organization/webchat/issues/513)) ([39dcc51](https://github.com/Hzxon-Organization/webchat/commit/39dcc51b0af872b91cd76910460844326f7ce768))
* **agent:** Say which cards cover a checked card ([#489](https://github.com/Hzxon-Organization/webchat/issues/489)) ([c0edd9a](https://github.com/Hzxon-Organization/webchat/commit/c0edd9ab98fea270ff9922a553f6352f8b856544))
* **agent:** Send run progress as quiet sync messages ([#511](https://github.com/Hzxon-Organization/webchat/issues/511)) ([d6d7d54](https://github.com/Hzxon-Organization/webchat/commit/d6d7d548b5364838fd620fe0b496c6576aab1db7))
* **agent:** Send the rules again after a compaction ([#512](https://github.com/Hzxon-Organization/webchat/issues/512)) ([cf526c1](https://github.com/Hzxon-Organization/webchat/commit/cf526c11664fb95cb9433b99a4a89f90b51c3b81))
* **agent:** Warn when the usage windows go missing ([#508](https://github.com/Hzxon-Organization/webchat/issues/508)) ([8cd9ec9](https://github.com/Hzxon-Organization/webchat/commit/8cd9ec9d733ba49650961e1f4af908fd8c29dfda))
* **desktop:** Publish releases with their update feed ([#483](https://github.com/Hzxon-Organization/webchat/issues/483)) ([9e0c4e7](https://github.com/Hzxon-Organization/webchat/commit/9e0c4e712f37930b501616febfea5cba64962f70))

## [0.31.0](https://github.com/Hzxon-Organization/webchat/compare/v0.30.0...v0.31.0) (2026-12-05)


### Features

* **agent:** Count the code in a card's check ([#476](https://github.com/Hzxon-Organization/webchat/issues/476)) ([fe12a9b](https://github.com/Hzxon-Organization/webchat/commit/fe12a9bf88cc5b70e589983a48a0b758b2812db6))
* **agent:** Give a card check the whole board ([#475](https://github.com/Hzxon-Organization/webchat/issues/475)) ([1a6bba9](https://github.com/Hzxon-Organization/webchat/commit/1a6bba9f8b82eab13e2be85d0d72ae6c1a84378e))


### Bug Fixes

* **agent:** Load only the instructions a turn needs ([#478](https://github.com/Hzxon-Organization/webchat/issues/478)) ([aaffff7](https://github.com/Hzxon-Organization/webchat/commit/aaffff771d6186689015f515fd0f1c166560b48b))

## [0.30.0](https://github.com/Hzxon/webchat/compare/v0.29.0...v0.30.0) (2026-12-04)


### Features

* **agents:** Add model controls to the card box ([#461](https://github.com/Hzxon/webchat/issues/461)) ([e47bdca](https://github.com/Hzxon/webchat/commit/e47bdca99c09b772b960b5d93423b13af1ea130e))
* **github:** Merge a pull request from WebChat ([#460](https://github.com/Hzxon/webchat/issues/460)) ([d4be878](https://github.com/Hzxon/webchat/commit/d4be878b4cf911f89ef09c8a9d326af842733ea7))
* **github:** Show a card's pull request in WebChat ([#459](https://github.com/Hzxon/webchat/issues/459)) ([4b4ff8c](https://github.com/Hzxon/webchat/commit/4b4ff8cffef673d9ddea11ea2f433ee544856ab4))


### Bug Fixes

* **agents:** Fix the brief's picker and run list ([#457](https://github.com/Hzxon/webchat/issues/457)) ([80d24e7](https://github.com/Hzxon/webchat/commit/80d24e79d0241a5f4a85eb1a91b1a579ade1c5fc))

## [0.29.0](https://github.com/Hzxon/webchat/compare/v0.28.0...v0.29.0) (2026-12-04)


### Features

* **agent:** Pick a card run's model, effort, mode ([#451](https://github.com/Hzxon/webchat/issues/451)) ([aaeea8f](https://github.com/Hzxon/webchat/commit/aaeea8f84a632332cba39413c64a0dfc76f8f7f4))
* **sync:** Ring agents and pages over SSE ([#456](https://github.com/Hzxon/webchat/issues/456)) ([cb480cc](https://github.com/Hzxon/webchat/commit/cb480ccc7a552d8671260f9f63fcf3433536f1ee))


### Bug Fixes

* **agent:** Keep watching a draft after a push ([#454](https://github.com/Hzxon/webchat/issues/454)) ([e52d586](https://github.com/Hzxon/webchat/commit/e52d586400ccf03bc611783145d7ee53328c9855))

## [0.28.0](https://github.com/Hzxon/webchat/compare/v0.27.0...v0.28.0) (2026-12-04)


### Features

* **agent:** Connect a local folder to a team ([#444](https://github.com/Hzxon/webchat/issues/444)) ([fb70eae](https://github.com/Hzxon/webchat/commit/fb70eaef721d99535ded31765eb74ca0edaa86f4))
* Give team agents shared context and skills ([#446](https://github.com/Hzxon/webchat/issues/446)) ([d96ca79](https://github.com/Hzxon/webchat/commit/d96ca79dbe941262bf59dd2021b9c079c64509b0))


### Bug Fixes

* **board:** Draw the card agent's box as a pill ([#449](https://github.com/Hzxon/webchat/issues/449)) ([22f239d](https://github.com/Hzxon/webchat/commit/22f239d623ad0c7f715992aec663c98adc3a3a1c))
* **board:** Stop the new card form adding twice ([#448](https://github.com/Hzxon/webchat/issues/448)) ([c758cf9](https://github.com/Hzxon/webchat/commit/c758cf97ef10df4fc9234c9ddf5d802c041759e5))

## [0.27.0](https://github.com/Hzxon/webchat/compare/v0.26.1...v0.27.0) (2026-12-04)


### Features

* **agent:** Offer files on @ and commands on / ([#442](https://github.com/Hzxon/webchat/issues/442)) ([8386509](https://github.com/Hzxon/webchat/commit/838650917ae6a32644c6a6fc57c0c784da2d18aa))
* **agent:** Pick a team or project in one place ([#443](https://github.com/Hzxon/webchat/issues/443)) ([8286de5](https://github.com/Hzxon/webchat/commit/8286de5a8ae937d295134593a358ea3a403d175b))


### Bug Fixes

* **client:** Send group mentions on iOS 15 ([#440](https://github.com/Hzxon/webchat/issues/440)) ([daab6c1](https://github.com/Hzxon/webchat/commit/daab6c1c180ff8bdd0b2313d3250b7fac3cf9fcb))

## [0.26.1](https://github.com/Hzxon/webchat/compare/v0.26.0...v0.26.1) (2026-12-03)


### Bug Fixes

* **agent:** Draw limits and toggle the details ([#439](https://github.com/Hzxon/webchat/issues/439)) ([7062eff](https://github.com/Hzxon/webchat/commit/7062effbd1092d34f6691ac80024aed38e38efe2))
* **agent:** Give a long prompt the box's width ([#435](https://github.com/Hzxon/webchat/issues/435)) ([bdf75e7](https://github.com/Hzxon/webchat/commit/bdf75e73fef1f2e9765f67a57dc164e8445421a8))
* **agent:** Keep a prompt's first word in titles ([#432](https://github.com/Hzxon/webchat/issues/432)) ([0507931](https://github.com/Hzxon/webchat/commit/0507931aa9a5f80e688ed7eb6540611615a41375))
* **agent:** Keep the reply placeholder on one line ([#434](https://github.com/Hzxon/webchat/issues/434)) ([7f7c54a](https://github.com/Hzxon/webchat/commit/7f7c54a08444e0f56bbc8a270c71a2c14421fb8c))
* **agent:** Make a team row's add button clickable ([#436](https://github.com/Hzxon/webchat/issues/436)) ([b0d3ba7](https://github.com/Hzxon/webchat/commit/b0d3ba7f8517b6085c569ad8b13411533a309ef9))
* **agent:** Name a skill step and space the steps ([#438](https://github.com/Hzxon/webchat/issues/438)) ([6c11066](https://github.com/Hzxon/webchat/commit/6c11066363b5c6751a5e2561bca12d6be0ae9fa9))
* **agent:** Show a session's answer only once ([#431](https://github.com/Hzxon/webchat/issues/431)) ([9602c3d](https://github.com/Hzxon/webchat/commit/9602c3d44d4071e445ba1d73da2c3af31534fac6))
* **desktop:** Flag a socket path Electron refuses ([#433](https://github.com/Hzxon/webchat/issues/433)) ([374f755](https://github.com/Hzxon/webchat/commit/374f75554182dd8ea9af013bdecfc5df9caa094e))

## [0.26.0](https://github.com/Hzxon/webchat/compare/v0.25.0...v0.26.0) (2026-12-03)


### Features

* **agent:** Ask from a team row in the sidebar ([#425](https://github.com/Hzxon/webchat/issues/425)) ([4c0b849](https://github.com/Hzxon/webchat/commit/4c0b8494363ef803329885eee316e6df91687c43))
* **agent:** Size the reply box to 75% of the pane ([#426](https://github.com/Hzxon/webchat/issues/426)) ([47b99f4](https://github.com/Hzxon/webchat/commit/47b99f42d4149255e133462bc1736158fe066fba))

## [0.25.0](https://github.com/Hzxon/webchat/compare/v0.24.0...v0.25.0) (2026-12-03)


### Features

* **agent:** Finish New project, drop Add folder ([#420](https://github.com/Hzxon/webchat/issues/420)) ([236786e](https://github.com/Hzxon/webchat/commit/236786e740f7f1bc8ad69424a2901e996de1d280))
* **agent:** Let the owner pick where to clone ([#417](https://github.com/Hzxon/webchat/issues/417)) ([e0ef05b](https://github.com/Hzxon/webchat/commit/e0ef05bb2c01baa855078674f9f2a0fb8aaf953c))
* **agent:** Make a project of several folders ([#419](https://github.com/Hzxon/webchat/issues/419)) ([20e8155](https://github.com/Hzxon/webchat/commit/20e81554317b0c2b9eb0e382713787360e558c35))


### Bug Fixes

* **agent:** Pin the reply box and tidy the rail ([#423](https://github.com/Hzxon/webchat/issues/423)) ([13dd269](https://github.com/Hzxon/webchat/commit/13dd2697539b59a20a513bdc712be066af9729b8))
* **auth:** Fit the sign-in scene to any width ([#422](https://github.com/Hzxon/webchat/issues/422)) ([470c1a1](https://github.com/Hzxon/webchat/commit/470c1a10065ad3097499d959d3f46b3752bf2d1d))
* **auth:** Fix the sign-in board scene's cards ([#421](https://github.com/Hzxon/webchat/issues/421)) ([cd73d7b](https://github.com/Hzxon/webchat/commit/cd73d7b2a5f3afba1feebe46b584d0f93a37baad))
* **desktop:** Show the app's own agent only once ([#418](https://github.com/Hzxon/webchat/issues/418)) ([1f49081](https://github.com/Hzxon/webchat/commit/1f4908145decb471c06124750b2c19467b589c39))
* **github:** Keep the poll if the All search fails ([#414](https://github.com/Hzxon/webchat/issues/414)) ([a9e8519](https://github.com/Hzxon/webchat/commit/a9e85192c8c3a7537077930983460f8e3d2d72c4))

## [0.24.0](https://github.com/Hzxon/webchat/compare/v0.23.0...v0.24.0) (2026-12-03)


### Features

* **agents:** Drop Put to sleep from the pane ([#399](https://github.com/Hzxon/webchat/issues/399)) ([e78939c](https://github.com/Hzxon/webchat/commit/e78939cdc4db2ebfd7e2d01d151d772bad33f492))
* **agents:** Float the prompt box and show limits ([#400](https://github.com/Hzxon/webchat/issues/400)) ([fe30a27](https://github.com/Hzxon/webchat/commit/fe30a27bdb286a408c9d0829eca97936e0481278))
* **agents:** Keep picked folders out of teams ([#398](https://github.com/Hzxon/webchat/issues/398)) ([a76b2b3](https://github.com/Hzxon/webchat/commit/a76b2b3003d5d05e30273aaaf4612aea72387ffe))
* **agents:** Open the model picker upward ([#409](https://github.com/Hzxon/webchat/issues/409)) ([9ba7e30](https://github.com/Hzxon/webchat/commit/9ba7e307b6d184b38f8425207a26fc365a7ba8dc))
* **agents:** Show the mode the harness runs in ([#395](https://github.com/Hzxon/webchat/issues/395)) ([f8c4bba](https://github.com/Hzxon/webchat/commit/f8c4bba1b2fd5c7461334e9f978cf9ef3ec66549))
* **board:** Make the board the only place ([#412](https://github.com/Hzxon/webchat/issues/412)) ([6f8fa41](https://github.com/Hzxon/webchat/commit/6f8fa416f1ed2241f59411b699c4560f853abfdf))
* Call projects teams on every screen ([#397](https://github.com/Hzxon/webchat/issues/397)) ([9935e85](https://github.com/Hzxon/webchat/commit/9935e8549047353b193ead469ece4df81e330dfd))
* **client:** Redesign the sign-in screen ([#402](https://github.com/Hzxon/webchat/issues/402)) ([9aec229](https://github.com/Hzxon/webchat/commit/9aec229fe9d79b20dc41594bbe5c15b2f5ae0e61))
* **github:** Show only a team's own pull requests ([#401](https://github.com/Hzxon/webchat/issues/401)) ([edf4211](https://github.com/Hzxon/webchat/commit/edf4211dad4ca49a6418b5c437e37abc6ca51bf0))
* Split the frame's panes by tone, not lines ([#403](https://github.com/Hzxon/webchat/issues/403)) ([ca7065e](https://github.com/Hzxon/webchat/commit/ca7065e53b58c9400e0b4da931e459df97632e36))


### Bug Fixes

* **board:** Fit card faces to phones and the list ([#404](https://github.com/Hzxon/webchat/issues/404)) ([e812dcb](https://github.com/Hzxon/webchat/commit/e812dcbc81c540d1584869667e59ff6a30dfd9f5))
* **board:** Fix accessibility of board cards ([#407](https://github.com/Hzxon/webchat/issues/407)) ([faf376a](https://github.com/Hzxon/webchat/commit/faf376abc7ed59c4e908c7245c3db7cb9509c7b7))
* **board:** Guard card drafts, show errors in peek ([#405](https://github.com/Hzxon/webchat/issues/405)) ([4cb6fe1](https://github.com/Hzxon/webchat/commit/4cb6fe1bc10effff62b852e6f3ffd63f53edaad6))
* **board:** Keep board menus whole and in focus ([#406](https://github.com/Hzxon/webchat/issues/406)) ([a22edc0](https://github.com/Hzxon/webchat/commit/a22edc024567e25d4aa01da5082e697ea20471bf))
* **client:** Define the motion variables ([#408](https://github.com/Hzxon/webchat/issues/408)) ([4dafa25](https://github.com/Hzxon/webchat/commit/4dafa2543e4b9e22fffc39b340eb49cda74cd292))
* **client:** Drop the alert sound click banner ([#413](https://github.com/Hzxon/webchat/issues/413)) ([9f09183](https://github.com/Hzxon/webchat/commit/9f091834d5252bc261b7f224dce8ca321633dd3a))
* **github:** Line up the footer with the sidebar ([#411](https://github.com/Hzxon/webchat/issues/411)) ([f9ccd25](https://github.com/Hzxon/webchat/commit/f9ccd257c9dde12772ef2ec53147f4773c23eb24))
* **github:** Split the poll into one search each ([#410](https://github.com/Hzxon/webchat/issues/410)) ([213edc3](https://github.com/Hzxon/webchat/commit/213edc3889b1f465874e925e4096aec32f2ce228))

## [0.23.0](https://github.com/Hzxon/webchat/compare/v0.22.0...v0.23.0) (2026-12-03)


### Features

* **agent:** Connect any folder as a workspace ([#392](https://github.com/Hzxon/webchat/issues/392)) ([b0175b9](https://github.com/Hzxon/webchat/commit/b0175b977239e1e43ef4b97b18c1fee6e8a30303))
* **agents:** Name the model and effort it runs ([#393](https://github.com/Hzxon/webchat/issues/393)) ([7de82fb](https://github.com/Hzxon/webchat/commit/7de82fb3d1b33eef81e0db73b2ff34d9e58ab5de))
* **desktop:** Check for updates by hand ([#389](https://github.com/Hzxon/webchat/issues/389)) ([e80986c](https://github.com/Hzxon/webchat/commit/e80986c7d1e0afcfe90a29ce8aab67ecfef87113))
* **desktop:** Draw the title bar in the page ([#394](https://github.com/Hzxon/webchat/issues/394)) ([87a3773](https://github.com/Hzxon/webchat/commit/87a377362f6097c15a6570968544541e4c1d2ec9))

## [0.22.0](https://github.com/Hzxon/webchat/compare/v0.21.0...v0.22.0) (2026-12-03)


### Features

* **client:** Replace Astryx with CSS Modules ([#388](https://github.com/Hzxon/webchat/issues/388)) ([2271644](https://github.com/Hzxon/webchat/commit/22716440d6f8d50d4e1322549a9a790900fdbf5b))
* **client:** Trim and tune the chat's animations ([#384](https://github.com/Hzxon/webchat/issues/384)) ([495e33c](https://github.com/Hzxon/webchat/commit/495e33c824b2a304605d87714a964712006c31b8))
* **desktop:** Connect a folder picked in the app ([#377](https://github.com/Hzxon/webchat/issues/377)) ([5a62f9c](https://github.com/Hzxon/webchat/commit/5a62f9c65d2191bd2e2d5d15862b7bcf0a05e90f))
* **desktop:** Keep the app open, show load errors ([#380](https://github.com/Hzxon/webchat/issues/380)) ([aa7af7e](https://github.com/Hzxon/webchat/commit/aa7af7eec968b9ba82a33a1d7c9e51ee48605d48))
* **desktop:** Let an agent drive a test copy ([#379](https://github.com/Hzxon/webchat/issues/379)) ([388e103](https://github.com/Hzxon/webchat/commit/388e1035daa6f35569ad390c7ec68e39aea200f1))


### Bug Fixes

* **agents:** Answer teammates only on API billing ([#387](https://github.com/Hzxon/webchat/issues/387)) ([a6c2386](https://github.com/Hzxon/webchat/commit/a6c2386b8434b6bb3b3fbf841781fa7295d74653))
* **agents:** Clean up the agent screens in the app ([#382](https://github.com/Hzxon/webchat/issues/382)) ([a96292f](https://github.com/Hzxon/webchat/commit/a96292f015ecedc264f3fc8cdade6551c9244ce2))
* **client:** Fit notifications to the desktop app ([#381](https://github.com/Hzxon/webchat/issues/381)) ([646b366](https://github.com/Hzxon/webchat/commit/646b366cb9d66c3134a6fdb03f0b62e157c032c1))
* **client:** Polish sidebar, sign-in and board UI ([#383](https://github.com/Hzxon/webchat/issues/383)) ([c3509a2](https://github.com/Hzxon/webchat/commit/c3509a2e9cd4226e6468fa1b94d11fd17d573df0))
* **desktop:** Fix close alerts, Cmd+W, lost agents ([#385](https://github.com/Hzxon/webchat/issues/385)) ([3f44c1e](https://github.com/Hzxon/webchat/commit/3f44c1e51070c3887e979956d1c1ca25187f89fb))


### Performance Improvements

* **server:** Send built client files compressed ([#386](https://github.com/Hzxon/webchat/issues/386)) ([10392fe](https://github.com/Hzxon/webchat/commit/10392feed774999827ac8390a6ef1628ac78c39a))

## [0.21.0](https://github.com/Hzxon/webchat/compare/v0.20.0...v0.21.0) (2026-12-02)


### Features

* **agent:** Read the board by index in checks ([#375](https://github.com/Hzxon/webchat/issues/375)) ([a983599](https://github.com/Hzxon/webchat/commit/a9835994e85ac41950cdeb3d3675f5476f71747c))
* **agent:** Run own-setup Antigravity unsandboxed ([#373](https://github.com/Hzxon/webchat/issues/373)) ([3edc880](https://github.com/Hzxon/webchat/commit/3edc88052302c7bf8ac7c7befbcc91d6af7a1f21))
* **agent:** Turn on Claude in Chrome in own setup ([#370](https://github.com/Hzxon/webchat/issues/370)) ([9aab4ee](https://github.com/Hzxon/webchat/commit/9aab4ee5aabd0b780c68cc96bd21b5cb15ac5fbd))
* **board:** Bind a card's check to its text ([#372](https://github.com/Hzxon/webchat/issues/372)) ([0cae09f](https://github.com/Hzxon/webchat/commit/0cae09f9d71ff10291a1755fa3d176ffb867003f))

## [0.20.0](https://github.com/Hzxon/webchat/compare/v0.19.0...v0.20.0) (2026-12-02)


### Features

* **desktop:** Install the app with one command ([#366](https://github.com/Hzxon/webchat/issues/366)) ([33f61b2](https://github.com/Hzxon/webchat/commit/33f61b282fba202d98fdebd549bfc5528afb2e18))


### Bug Fixes

* **deps:** Override desktop minimatch to 11 ([#361](https://github.com/Hzxon/webchat/issues/361)) ([c3fc0f8](https://github.com/Hzxon/webchat/commit/c3fc0f844a57ea5af7e325475f15b3d0c1d5ffa0))

## [0.19.0](https://github.com/Hzxon/webchat/compare/v0.18.0...v0.19.0) (2026-12-01)


### Features

* **agent:** Answer a group mention talk-only ([#356](https://github.com/Hzxon/webchat/issues/356)) ([2ad8ce9](https://github.com/Hzxon/webchat/commit/2ad8ce9fed92b8dec846a6727c85de7cfd9021b6))
* **agent:** Answer its owner's mention in a group ([#351](https://github.com/Hzxon/webchat/issues/351)) ([d08ac71](https://github.com/Hzxon/webchat/commit/d08ac71d60dc1cf8b2839599fda2ec6c57b176f1))
* **agent:** Give a teammate a talk-only answer ([#353](https://github.com/Hzxon/webchat/issues/353)) ([f086174](https://github.com/Hzxon/webchat/commit/f0861744e713d6bc7436a5f0b2c4a261c1cb1e05))
* **agent:** Install as one program for its owner ([#352](https://github.com/Hzxon/webchat/issues/352)) ([ac62c48](https://github.com/Hzxon/webchat/commit/ac62c48b3d78a73b94405a388d85026bcd5565a6))
* **agent:** Run every turn in the owner's setup ([#346](https://github.com/Hzxon/webchat/issues/346)) ([f475601](https://github.com/Hzxon/webchat/commit/f475601865d8633d723d8320d9c6456cda28ae23))
* **agents:** Fill details for every harness ([#317](https://github.com/Hzxon/webchat/issues/317)) ([760f0ee](https://github.com/Hzxon/webchat/commit/760f0ee3228427ce04271fcc46fefab4ba71a937))
* **agent:** Warn on own-session overlaps ([#319](https://github.com/Hzxon/webchat/issues/319)) ([652b8da](https://github.com/Hzxon/webchat/commit/652b8da8dabddd1f781afb53b8c149b7ecf6d0ba))
* **board:** Add proposals at once, in plain words ([#341](https://github.com/Hzxon/webchat/issues/341)) ([bf7c9a7](https://github.com/Hzxon/webchat/commit/bf7c9a7cf388a52d5f9064da0642caf69bf87d30))
* **desktop:** Ship WebChat as a desktop app ([#354](https://github.com/Hzxon/webchat/issues/354)) ([94cdf6d](https://github.com/Hzxon/webchat/commit/94cdf6dbda6c14abe30ab95edb6f1b0f51717b43))
* **desktop:** Talk to the agent through the app ([#357](https://github.com/Hzxon/webchat/issues/357)) ([4b0be70](https://github.com/Hzxon/webchat/commit/4b0be705afd2fedca12533a07c0d70d88fdaec28))


### Bug Fixes

* **agent:** Harden group answers after review ([#355](https://github.com/Hzxon/webchat/issues/355)) ([d9b7ae0](https://github.com/Hzxon/webchat/commit/d9b7ae0689f93b8c13d7aa470cc13e217dc41168))
* **agent:** Harden the runner and harness adapters ([#321](https://github.com/Hzxon/webchat/issues/321)) ([756b8d0](https://github.com/Hzxon/webchat/commit/756b8d08058344b94c2910c04f97227dccfe4dde))
* **agent:** Keep the keyholder running and in sync ([#322](https://github.com/Hzxon/webchat/issues/322)) ([6a2f37d](https://github.com/Hzxon/webchat/commit/6a2f37dbbc5c60d2e109be29fd294289c920db8d))
* **chat:** Act only on verified messages and files ([#324](https://github.com/Hzxon/webchat/issues/324)) ([b5abc03](https://github.com/Hzxon/webchat/commit/b5abc037744d7261c29855d90571a2f2c08d679d))
* **client:** Stop page freezes and lost doc edits ([#325](https://github.com/Hzxon/webchat/issues/325)) ([90db38b](https://github.com/Hzxon/webchat/commit/90db38ba478e93a8a6057edf675991ef92c1db91))
* **server:** Check the chat key under its lock ([#347](https://github.com/Hzxon/webchat/issues/347)) ([2a9c972](https://github.com/Hzxon/webchat/commit/2a9c9722cc40aa151271671c3d25ac3f52490411))
* **server:** Close races, leaks and crash paths ([#323](https://github.com/Hzxon/webchat/issues/323)) ([7a5e822](https://github.com/Hzxon/webchat/commit/7a5e82296bc25d47f225a99e1da0f5cc54e6e853))

## [0.18.0](https://github.com/Hzxon/webchat/compare/v0.17.0...v0.18.0) (2026-11-22)


### Features

* **agents:** Choose a folder in Finder ([#311](https://github.com/Hzxon/webchat/issues/311)) ([341bd3f](https://github.com/Hzxon/webchat/commit/341bd3ffb4dc3f2cd33dbbad4718b911286dc4c3))
* **agents:** Pick a session's effort per model ([#316](https://github.com/Hzxon/webchat/issues/316)) ([31b5045](https://github.com/Hzxon/webchat/commit/31b5045731daf2efcece15d1b676bc6ce4a81954))
* **agents:** Shrink the ask box and its options ([#315](https://github.com/Hzxon/webchat/issues/315)) ([1bdc635](https://github.com/Hzxon/webchat/commit/1bdc6350bc58b47c13670c2f895cd9e74b51e7fd))
* **agents:** Switch setup mid-session ([#312](https://github.com/Hzxon/webchat/issues/312)) ([5cbb4f5](https://github.com/Hzxon/webchat/commit/5cbb4f54f7fa28b25ae0cd50445938ce8ecbf9af))

## [0.17.0](https://github.com/Hzxon/webchat/compare/v0.16.0...v0.17.0) (2026-11-22)


### Features

* **agents:** Let New chat run with no folder ([#308](https://github.com/Hzxon/webchat/issues/308)) ([3d0b4df](https://github.com/Hzxon/webchat/commit/3d0b4dfc3b6cebe45a86a3904230445f12166760))

## [0.16.0](https://github.com/Hzxon/webchat/compare/v0.15.1...v0.16.0) (2026-11-22)


### Features

* **agents:** Let New chat run outside a project ([#307](https://github.com/Hzxon/webchat/issues/307)) ([483397c](https://github.com/Hzxon/webchat/commit/483397cded2c71b5d9b60ac3a833ecb0a35f9692))


### Bug Fixes

* **agent:** Keep setup's second answer ([#306](https://github.com/Hzxon/webchat/issues/306)) ([7c08b18](https://github.com/Hzxon/webchat/commit/7c08b18a7dd4bc5be25a0bed23108b517bdfd2e7))
* **chat:** Draw New chat as a compose icon ([#304](https://github.com/Hzxon/webchat/issues/304)) ([808ab62](https://github.com/Hzxon/webchat/commit/808ab6287f69791ad06ca970e4c63361ae145be2))

## [0.15.1](https://github.com/Hzxon/webchat/compare/v0.15.0...v0.15.1) (2026-11-22)


### Bug Fixes

* **agent:** Say why doctor finds a service stopped ([#303](https://github.com/Hzxon/webchat/issues/303)) ([3740a33](https://github.com/Hzxon/webchat/commit/3740a338357b8ffc06b7b8edf5551da972b94dcd))
* **agent:** Stop a refused keyholder restarting ([#301](https://github.com/Hzxon/webchat/issues/301)) ([9fe6642](https://github.com/Hzxon/webchat/commit/9fe6642e72300b0c4c8f3004747a6b9444145951))

## [0.15.0](https://github.com/Hzxon/webchat/compare/v0.14.1...v0.15.0) (2026-11-22)


### Features

* **agent:** Run a member's session in their own setup ([#284](https://github.com/Hzxon/webchat/issues/284)) ([c75b32c](https://github.com/Hzxon/webchat/commit/c75b32cdabe2537abbe4ce95c41843b4b37b9f80))
* **agents:** Continue a terminal's session ([#289](https://github.com/Hzxon/webchat/issues/289)) ([3c929fe](https://github.com/Hzxon/webchat/commit/3c929feb9e535484845a391bb9c374cccef36c6e))
* **agents:** Lay out agent settings and connect ([#300](https://github.com/Hzxon/webchat/issues/300)) ([8325068](https://github.com/Hzxon/webchat/commit/83250682e53a4bbe1556f335c6eb166b905ee691))
* **agents:** Lay out the coding agents window as designed ([#298](https://github.com/Hzxon/webchat/issues/298)) ([6f7c751](https://github.com/Hzxon/webchat/commit/6f7c751ae63c259d0cf52bb326d4c54527dec063))
* **agents:** Show a session's steps as a timeline ([#285](https://github.com/Hzxon/webchat/issues/285)) ([75e16c6](https://github.com/Hzxon/webchat/commit/75e16c68070c018f18e448ec50639c2999e8ca45))
* **agents:** Show what a session runs with ([#287](https://github.com/Hzxon/webchat/issues/287)) ([daa1df7](https://github.com/Hzxon/webchat/commit/daa1df7f8e04b1b9688a51dc180db39e84724715))
* **agents:** Steer a session and hand it over ([#288](https://github.com/Hzxon/webchat/issues/288)) ([5f76c9c](https://github.com/Hzxon/webchat/commit/5f76c9c4c9a61a2852270bee592e30df19c32208))
* **agent:** Wait when a run's files overlap ([#276](https://github.com/Hzxon/webchat/issues/276)) ([2eeb2bb](https://github.com/Hzxon/webchat/commit/2eeb2bb60a0e7b11e9206a8e519472ede756b3ef))
* **board:** Dismiss waiting proposal drafts ([#280](https://github.com/Hzxon/webchat/issues/280)) ([2dbda5f](https://github.com/Hzxon/webchat/commit/2dbda5f3bd9faecea8289268227eeaf906f0586e))
* **board:** Draft a new card with your agent ([#286](https://github.com/Hzxon/webchat/issues/286)) ([c61c998](https://github.com/Hzxon/webchat/commit/c61c998530b363a36c7feebed207ffeeeb68f62e))
* **board:** Lay out a card's peek as designed ([#290](https://github.com/Hzxon/webchat/issues/290)) ([8c517ae](https://github.com/Hzxon/webchat/commit/8c517ae2ba13477059d3c9331967a7761c0b3328))
* **board:** Lay out the board and peek as designed ([#299](https://github.com/Hzxon/webchat/issues/299)) ([1c4e10e](https://github.com/Hzxon/webchat/commit/1c4e10e7b987a88dcd14d2fc4876a4127f4cb63f))
* **board:** Open every card in two panels ([#293](https://github.com/Hzxon/webchat/issues/293)) ([3f0d8ed](https://github.com/Hzxon/webchat/commit/3f0d8ed50b385f98bc7ffd5c9537d2d5b4365977))
* **board:** Wait for the cards After names ([#277](https://github.com/Hzxon/webchat/issues/277)) ([188e762](https://github.com/Hzxon/webchat/commit/188e762fc003af1bda115974fb23152ea4783185))
* **chat:** Lay out the chat pane as designed ([#295](https://github.com/Hzxon/webchat/issues/295)) ([ff3a558](https://github.com/Hzxon/webchat/commit/ff3a5582296cee56a6d153617442fe2801032248))
* **client:** Collapse the sidebar to a rail ([#255](https://github.com/Hzxon/webchat/issues/255)) ([de5dbba](https://github.com/Hzxon/webchat/commit/de5dbbae519e517256660f4dc50ff5efe249b480))
* **client:** List the cards that need you ([#272](https://github.com/Hzxon/webchat/issues/272)) ([31833b9](https://github.com/Hzxon/webchat/commit/31833b9caa44bb49d86160e6ec27ee44d9ce5451))
* **client:** Move the board and panes to Astryx ([#251](https://github.com/Hzxon/webchat/issues/251)) ([3cbd931](https://github.com/Hzxon/webchat/commit/3cbd9317ad24b9bf0b3ae881d69f4cb92a6f4e26))
* **client:** Move the chat's controls to Astryx ([#250](https://github.com/Hzxon/webchat/issues/250)) ([3e5a482](https://github.com/Hzxon/webchat/commit/3e5a482ad66ddb56cb03ddb65140dd13ffecb5ac))
* **client:** Move the dialogs to Astryx ([#248](https://github.com/Hzxon/webchat/issues/248)) ([10e5cdf](https://github.com/Hzxon/webchat/commit/10e5cdfae83c0adefcdc39fc3ec0f7d9fc18e4e1))
* **client:** Move the sidebar to Astryx ([#249](https://github.com/Hzxon/webchat/issues/249)) ([9b17f35](https://github.com/Hzxon/webchat/commit/9b17f35cd81594bc3c04182f9af23b685b9af771))
* **client:** Open a board card in a peek ([#257](https://github.com/Hzxon/webchat/issues/257)) ([b42467d](https://github.com/Hzxon/webchat/commit/b42467def2c25fd4d87ca2e1ab6de1705f00855b))
* **client:** Restyle the app with warm neutrals ([#254](https://github.com/Hzxon/webchat/issues/254)) ([d588a8a](https://github.com/Hzxon/webchat/commit/d588a8a627b0fe611e4755c1837f7ced315c57d5))
* **client:** Show a card's run in its peek ([#259](https://github.com/Hzxon/webchat/issues/259)) ([961cc0d](https://github.com/Hzxon/webchat/commit/961cc0d842e710ee8aeaf2a4c7636cbfbdef55e7))
* **client:** Show proposal drafts as cards ([#274](https://github.com/Hzxon/webchat/issues/274)) ([bce10c1](https://github.com/Hzxon/webchat/commit/bce10c11f912a0f3b9f5e1175ce09a8e2bbcc5f4))
* **client:** Try Astryx on the sign-in screen ([#247](https://github.com/Hzxon/webchat/issues/247)) ([605bb1b](https://github.com/Hzxon/webchat/commit/605bb1bb3ba0cb707855b0ace376d90910bd4f9c))
* Fix daily-use problems from the UX audit ([#266](https://github.com/Hzxon/webchat/issues/266)) ([362d824](https://github.com/Hzxon/webchat/commit/362d82459180b33e8fc32c0328e7c1540d16f0d2))
* **frame:** Add the app frame and member menus ([#297](https://github.com/Hzxon/webchat/issues/297)) ([079a595](https://github.com/Hzxon/webchat/commit/079a595cd6ea8e0234592369c776b043dca347af))
* **github:** Show pull requests in lanes ([#296](https://github.com/Hzxon/webchat/issues/296)) ([4a2e82e](https://github.com/Hzxon/webchat/commit/4a2e82ec5134bfbeece96e569bf26125bc29852f))


### Bug Fixes

* **board:** Read a wrapped proposal status ([#279](https://github.com/Hzxon/webchat/issues/279)) ([81207b4](https://github.com/Hzxon/webchat/commit/81207b4415e8d3c93043a50435a0efed07c9e082))
* **claim:** Claim an item with a tag first ([#271](https://github.com/Hzxon/webchat/issues/271)) ([daaa847](https://github.com/Hzxon/webchat/commit/daaa8471d4594528cceb475dfbec634e48e38d52))
* **client:** Give dialogs the page's text color ([#275](https://github.com/Hzxon/webchat/issues/275)) ([01e0ac9](https://github.com/Hzxon/webchat/commit/01e0ac94ead059404a09d3523e97b6b2ecb375c3))
* **client:** Load the page on iOS 15 ([#273](https://github.com/Hzxon/webchat/issues/273)) ([beb299f](https://github.com/Hzxon/webchat/commit/beb299f88f45f461177c96d37aec07fa438ae0fc))
* **client:** Load the whole history of agent chats ([#283](https://github.com/Hzxon/webchat/issues/283)) ([7ae616d](https://github.com/Hzxon/webchat/commit/7ae616de96d2bdb27658ded4e1515afa778e8689))
* **client:** Polyfill popovers for Safari below 17 ([#256](https://github.com/Hzxon/webchat/issues/256)) ([db02a0b](https://github.com/Hzxon/webchat/commit/db02a0b1193bac022f3ac5212c14c1121a994301))
* **deps:** Override zod to patched 4.6.7 ([#281](https://github.com/Hzxon/webchat/issues/281)) ([27d59a9](https://github.com/Hzxon/webchat/commit/27d59a928e3aff2f8cc624a036165085b2889e48))

## [0.14.1](https://github.com/Hzxon/webchat/compare/v0.14.0...v0.14.1) (2026-11-14)


### Bug Fixes

* **agents:** Approve an agent with no project ([#245](https://github.com/Hzxon/webchat/issues/245)) ([95c916a](https://github.com/Hzxon/webchat/commit/95c916a89ead76bd676db2cd40569fb54273ddd1))

## [0.14.0](https://github.com/Hzxon/webchat/compare/v0.13.0...v0.14.0) (2026-11-14)


### Features

* **agent:** Support Antigravity as a coding agent ([#244](https://github.com/Hzxon/webchat/issues/244)) ([26ac68a](https://github.com/Hzxon/webchat/commit/26ac68a487a584ced7231d2601ff69906a64cf80))
* **agent:** Support Hermes as a coding agent ([#243](https://github.com/Hzxon/webchat/issues/243)) ([58183a0](https://github.com/Hzxon/webchat/commit/58183a041ee86da80bb63bbde0870c5b1e01c485))


### Bug Fixes

* **chat:** Show a tall photo from its top ([#241](https://github.com/Hzxon/webchat/issues/241)) ([5a79297](https://github.com/Hzxon/webchat/commit/5a79297986e68939ed547f955c38ec046731bcc3))

## [0.13.0](https://github.com/Hzxon/webchat/compare/v0.12.0...v0.13.0) (2026-11-14)


### Features

* **agent:** Send a run's screenshots to its owner ([#240](https://github.com/Hzxon/webchat/issues/240)) ([0dea6ee](https://github.com/Hzxon/webchat/commit/0dea6ee5bb3521a75095d74159800479428d4c54))
* **chat:** Send photos and files ([#238](https://github.com/Hzxon/webchat/issues/238)) ([74a7456](https://github.com/Hzxon/webchat/commit/74a7456eee001c6297db01a93ec81faa42abcaea))
* **files:** Store encrypted files for 7 days ([#236](https://github.com/Hzxon/webchat/issues/236)) ([e6fc30c](https://github.com/Hzxon/webchat/commit/e6fc30cba302117afc9b255d8c514ad41e296f9c))


### Bug Fixes

* **agent:** Size a card draft's message for a card ([#237](https://github.com/Hzxon/webchat/issues/237)) ([44090b8](https://github.com/Hzxon/webchat/commit/44090b85618b2faa1288d676b4b2fad825e57f3d))

## [0.12.0](https://github.com/Hzxon/webchat/compare/v0.11.1...v0.12.0) (2026-11-13)


### Features

* **agent:** Let a run check its work in a browser ([#235](https://github.com/Hzxon/webchat/issues/235)) ([b98b38b](https://github.com/Hzxon/webchat/commit/b98b38bfc8d11b03aadcef8ec02d3d5bc03a8970))


### Bug Fixes

* **agent:** Let a sandboxed shell run unasked ([#233](https://github.com/Hzxon/webchat/issues/233)) ([8240882](https://github.com/Hzxon/webchat/commit/8240882afe651305c1b39909c68d4d0b587f2593))

## [0.11.1](https://github.com/Hzxon/webchat/compare/v0.11.0...v0.11.1) (2026-11-13)


### Bug Fixes

* **push:** Hide iOS 16.4 banner after Bark link ([#228](https://github.com/Hzxon/webchat/issues/228)) ([040ba5d](https://github.com/Hzxon/webchat/commit/040ba5dc81469c26e4f7c6143621fb109ff70c33))

## [0.11.0](https://github.com/Hzxon/webchat/compare/v0.10.0...v0.11.0) (2026-11-13)


### Features

* **agent:** Number a card from the terminal ([#225](https://github.com/Hzxon/webchat/issues/225)) ([506690e](https://github.com/Hzxon/webchat/commit/506690ea19f930cd6d83a3d69cf633fd65749666))
* **agents:** Say on the row when proposals wait ([#227](https://github.com/Hzxon/webchat/issues/227)) ([80a0827](https://github.com/Hzxon/webchat/commit/80a082796b473e63fbd785a628a52227fac0fc6f))
* **board:** Show proposals waiting for the owner ([#222](https://github.com/Hzxon/webchat/issues/222)) ([eb8c3c4](https://github.com/Hzxon/webchat/commit/eb8c3c459290892dccdd1aeba6a5183ab345c675))


### Bug Fixes

* **agent:** Pace proposal drafts under send limit ([#224](https://github.com/Hzxon/webchat/issues/224)) ([0911f5f](https://github.com/Hzxon/webchat/commit/0911f5f19d2c7d67afcab4de758ff6782055db9f))
* **agent:** Start setup's commands in / ([#217](https://github.com/Hzxon/webchat/issues/217)) ([fba35d6](https://github.com/Hzxon/webchat/commit/fba35d6fedbf8535a1170a1751f41773301d8295))
* **agent:** Wait for launchd to unload a service ([#218](https://github.com/Hzxon/webchat/issues/218)) ([4473251](https://github.com/Hzxon/webchat/commit/44732516b1d2ca1cc418b8f47a958a5a43f849dd))
* **sync:** Read the fingerprint before the lists ([#223](https://github.com/Hzxon/webchat/issues/223)) ([f33a56f](https://github.com/Hzxon/webchat/commit/f33a56f21c23968625948939ccf252995018b164))

## [0.10.0](https://github.com/Hzxon/webchat/compare/v0.9.0...v0.10.0) (2026-11-13)


### ⚠ BREAKING CHANGES

* **agent:** the Claude Code plugin no longer hosts the agent. Plugin users must run `webchat-agent setup`, which needs administrator rights; without them there is no agent.

### Features

* **agent:** Approve harness actions from WebChat ([#204](https://github.com/Hzxon/webchat/issues/204)) ([c8b6b26](https://github.com/Hzxon/webchat/commit/c8b6b265d1da91d2a58e5f59ea93a6ca99e7f1f3))
* **agent:** Build the locked room in setup ([#208](https://github.com/Hzxon/webchat/issues/208)) ([502fa12](https://github.com/Hzxon/webchat/commit/502fa122c804a48b983be4e6cc2ba2ff83a4ccd2))
* **agent:** Connect a folder on the owner's go ([#202](https://github.com/Hzxon/webchat/issues/202)) ([1e9d444](https://github.com/Hzxon/webchat/commit/1e9d444e0772a63500d72c7b5145ee20e8cc0efc))
* **agent:** Follow the server's release ([#210](https://github.com/Hzxon/webchat/issues/210)) ([bcfde91](https://github.com/Hzxon/webchat/commit/bcfde91bd78b15c10282015b43395c48c107187d))
* **agent:** Join the keyholder and runner ([#207](https://github.com/Hzxon/webchat/issues/207)) ([e74ed0c](https://github.com/Hzxon/webchat/commit/e74ed0cabc59920e8c84c6a4496ba470c951c9be))
* **agent:** Link harnesses from a supported list ([#201](https://github.com/Hzxon/webchat/issues/201)) ([af3876c](https://github.com/Hzxon/webchat/commit/af3876cfd65ac3e9aab9f71d49e381481adcab98))
* **agent:** Retire the plugin host ([#209](https://github.com/Hzxon/webchat/issues/209)) ([f988e65](https://github.com/Hzxon/webchat/commit/f988e65e70659e37462f0d2bdf45d46430afcc75))
* **agent:** Run ACP agents from a shipped list ([#203](https://github.com/Hzxon/webchat/issues/203)) ([279a148](https://github.com/Hzxon/webchat/commit/279a14885166106090f8132cd1728fa06dc7d305))
* **agent:** Set up the agent with one command ([#200](https://github.com/Hzxon/webchat/issues/200)) ([45fb74d](https://github.com/Hzxon/webchat/commit/45fb74d04172d4af33bc8b1aa2d68a5de9960669))
* **agent:** Ship the agent as one file per OS ([#199](https://github.com/Hzxon/webchat/issues/199)) ([baf3ac9](https://github.com/Hzxon/webchat/commit/baf3ac9052547cd9aa66a4ba90ea6daa125c4721))
* **board:** Let a card's owner hold its gates ([#189](https://github.com/Hzxon/webchat/issues/189)) ([ef07569](https://github.com/Hzxon/webchat/commit/ef07569c4505d1d7937dba8b0bd24683b68f60b5))
* **board:** Review a card like a pull request ([#190](https://github.com/Hzxon/webchat/issues/190)) ([83b9d1d](https://github.com/Hzxon/webchat/commit/83b9d1d9e9e233484c81b17049e1d4ae6b26a0a8))
* **board:** Show the roadmap as lanes ([#188](https://github.com/Hzxon/webchat/issues/188)) ([35cc583](https://github.com/Hzxon/webchat/commit/35cc5832035f62872eb0fe8d55a96d238245fc34))


### Bug Fixes

* **agent:** Copy the board's statuses that stand ([#195](https://github.com/Hzxon/webchat/issues/195)) ([bd1ee0a](https://github.com/Hzxon/webchat/commit/bd1ee0a3d9474a48ceaa0845d4da8aa65abf8280))
* **agent:** Fsck a bundle's objects on old git ([#212](https://github.com/Hzxon/webchat/issues/212)) ([5621744](https://github.com/Hzxon/webchat/commit/56217441c68f0892c4aec1f4f9919fb36337274a))
* **board:** Keep a card's reviews on a hand edit ([#197](https://github.com/Hzxon/webchat/issues/197)) ([78ca9ba](https://github.com/Hzxon/webchat/commit/78ca9bae442fc4577a37f680bc01ac41839609d6))
* **board:** Keep one editor open per board ([#196](https://github.com/Hzxon/webchat/issues/196)) ([d02a761](https://github.com/Hzxon/webchat/commit/d02a761718c9fb8429498e5ccc0d2658c403777f))
* Close four gaps from the security audit ([#185](https://github.com/Hzxon/webchat/issues/185)) ([b9a8a67](https://github.com/Hzxon/webchat/commit/b9a8a67c77c3fa58e23131f7b8084cc9c8251748))

## [0.9.0](https://github.com/Hzxon/webchat/compare/v0.8.0...v0.9.0) (2026-11-09)


### Features

* **agent:** Answer questions through Codex ([#180](https://github.com/Hzxon/webchat/issues/180)) ([b31211b](https://github.com/Hzxon/webchat/commit/b31211bb4ed73cbc9a36db777264a40fcf06af4c))
* **agent:** Pick the harness in each request ([#179](https://github.com/Hzxon/webchat/issues/179)) ([c841b29](https://github.com/Hzxon/webchat/commit/c841b29c3fbc7e16e2ba2c00a5104f7e44ed5ea0))
* **agent:** Redirect a paused run with the owner's words ([#181](https://github.com/Hzxon/webchat/issues/181)) ([1f65564](https://github.com/Hzxon/webchat/commit/1f65564137121fa089b416daee7043d0fc804723))
* **agent:** Serve the agent from a daemon ([#177](https://github.com/Hzxon/webchat/issues/177)) ([87a842e](https://github.com/Hzxon/webchat/commit/87a842e535d0b431b500b3b3cb7b83402f9a78b3))
* **agent:** Show a run's plan before it commits ([#182](https://github.com/Hzxon/webchat/issues/182)) ([d961ab7](https://github.com/Hzxon/webchat/commit/d961ab72dc5eb8bfc028ab43fea6d683056c5657))
* **agent:** Show each harness in Settings ([#176](https://github.com/Hzxon/webchat/issues/176)) ([82bceeb](https://github.com/Hzxon/webchat/commit/82bceeb602d8e998fee7fa3bf99337794c523c4d))
* **agent:** Show progress and pause a run on Stop ([#178](https://github.com/Hzxon/webchat/issues/178)) ([aa32826](https://github.com/Hzxon/webchat/commit/aa328260242e672be47992cc2cd303497d38f964))


### Bug Fixes

* **board:** Keep one true status on a card ([#171](https://github.com/Hzxon/webchat/issues/171)) ([adc10a3](https://github.com/Hzxon/webchat/commit/adc10a3e358c5bbf6182caedfd5da6b8800d3b5e))

## [0.8.0](https://github.com/Hzxon/webchat/compare/v0.7.0...v0.8.0) (2026-11-07)


### Features

* **agent:** Check a new card and number it on the board ([#166](https://github.com/Hzxon/webchat/issues/166)) ([04939dc](https://github.com/Hzxon/webchat/commit/04939dc70241d988a301029a5eb3d09ddd0c01b7))
* **agent:** Let the owner choose the run's Claude setup ([#165](https://github.com/Hzxon/webchat/issues/165)) ([a7d4a87](https://github.com/Hzxon/webchat/commit/a7d4a87d116d204dd275f3b9f240ba5586f93f96))
* **agent:** Make a card run follow the workflow ([#168](https://github.com/Hzxon/webchat/issues/168)) ([260bcb7](https://github.com/Hzxon/webchat/commit/260bcb7ab7874161fded82105f268c615a60ff17))
* **agent:** Refresh a question's copy on reply ([#160](https://github.com/Hzxon/webchat/issues/160)) ([b1e1886](https://github.com/Hzxon/webchat/commit/b1e1886d6f8787a9fd9c7106542dce5af2b53f4a))
* **board:** Make the board the repository's source ([#167](https://github.com/Hzxon/webchat/issues/167)) ([dbf0c4f](https://github.com/Hzxon/webchat/commit/dbf0c4f3f4e17a0710a0c31ba7c25f72e6d55ff3))


### Bug Fixes

* **agent:** Release waiting turns on connect ([#156](https://github.com/Hzxon/webchat/issues/156)) ([2caebcf](https://github.com/Hzxon/webchat/commit/2caebcfa309c9b1ce271372c98fecf1e789063f2))
* **agent:** Tell questions that cards open PRs ([#158](https://github.com/Hzxon/webchat/issues/158)) ([b719eac](https://github.com/Hzxon/webchat/commit/b719eac80a2d4b75db228baf4c080323a60b93d2))
* **client:** Cancel a new card or doc section ([#163](https://github.com/Hzxon/webchat/issues/163)) ([8cf52eb](https://github.com/Hzxon/webchat/commit/8cf52eb4c9419995d4ad7f8042c3842c76051147))

## [0.7.0](https://github.com/Hzxon/webchat/compare/v0.6.2...v0.7.0) (2026-11-07)


### Features

* **agent:** Put the agent to sleep and wake it ([#153](https://github.com/Hzxon/webchat/issues/153)) ([d0b0446](https://github.com/Hzxon/webchat/commit/d0b04464f732a97adef56ad360dcc04c3b5d4b50))
* **client:** Stop a running card from the board ([#151](https://github.com/Hzxon/webchat/issues/151)) ([242020c](https://github.com/Hzxon/webchat/commit/242020cd204e747bdef8bcc71e9eaf581e35aa8b))


### Bug Fixes

* **agent:** Pin keys the owner checked ([#145](https://github.com/Hzxon/webchat/issues/145)) ([d9b66cc](https://github.com/Hzxon/webchat/commit/d9b66cc9925c59e35b20311761337c95b4e4d95b))
* **agents:** Refuse a card another agent runs ([#143](https://github.com/Hzxon/webchat/issues/143)) ([ecc1f0c](https://github.com/Hzxon/webchat/commit/ecc1f0c8a69d7c76f6d4cafbb1d869f621293d92))
* **chat:** Tie quotes and reactions to the target ([#144](https://github.com/Hzxon/webchat/issues/144)) ([7df13e5](https://github.com/Hzxon/webchat/commit/7df13e51d7af5f0e862ec39c0b01c6ec5253be76))
* **client:** Hold reloads while an editor is open ([#141](https://github.com/Hzxon/webchat/issues/141)) ([8bb102b](https://github.com/Hzxon/webchat/commit/8bb102b3e58ff4165446f6f7ce3c41b414a9bff5))
* **client:** Turn to Projects for an open board ([#140](https://github.com/Hzxon/webchat/issues/140)) ([e6a5b5a](https://github.com/Hzxon/webchat/commit/e6a5b5a614a895d152981dc076c93b400834dbb9))
* **e2ee:** Bind the chat id into a key's wrap ([#150](https://github.com/Hzxon/webchat/issues/150)) ([9cf76db](https://github.com/Hzxon/webchat/commit/9cf76db99eb01f68e76302fcd3568a11f813711b))
* **e2ee:** Never seal with a key a link replaced ([#146](https://github.com/Hzxon/webchat/issues/146)) ([e2fca2d](https://github.com/Hzxon/webchat/commit/e2fca2dc1545bb134efbd312920411e3862ede02))
* **e2ee:** Never seal with an old key copy ([#152](https://github.com/Hzxon/webchat/issues/152)) ([d74ec2a](https://github.com/Hzxon/webchat/commit/d74ec2a9d0af073e42329e2f29699473d8a249b4))
* **e2ee:** Share key checks; refuse looped chains ([#147](https://github.com/Hzxon/webchat/issues/147)) ([def9222](https://github.com/Hzxon/webchat/commit/def922250d736ba54fe7bf3b89e6d6325c737a33))
* **projects:** Never hand a project to an agent ([#154](https://github.com/Hzxon/webchat/issues/154)) ([c10cb88](https://github.com/Hzxon/webchat/commit/c10cb88390446577fb1762a2919d0b13d58173d2))

## [0.6.2](https://github.com/Hzxon/webchat/compare/v0.6.1...v0.6.2) (2026-11-06)


### Bug Fixes

* **client:** Keep dialogs open after a drag out ([#138](https://github.com/Hzxon/webchat/issues/138)) ([9f5f6d4](https://github.com/Hzxon/webchat/commit/9f5f6d4de081943ab95b4585ab606eaaa0b563e5))
* **client:** Reopen the board after a reload ([#135](https://github.com/Hzxon/webchat/issues/135)) ([e6bd452](https://github.com/Hzxon/webchat/commit/e6bd45213cbc8c9cebbf1dfff0bfc2680a95a3e2))
* **client:** Retry the pairing poll after errors ([#136](https://github.com/Hzxon/webchat/issues/136)) ([34bb7cf](https://github.com/Hzxon/webchat/commit/34bb7cf46da63e43e226052a7e44f85d3e37f04b))

## [0.6.1](https://github.com/Hzxon/webchat/compare/v0.6.0...v0.6.1) (2026-11-06)


### Bug Fixes

* **agent:** Keep the pairing code across a deploy ([#134](https://github.com/Hzxon/webchat/issues/134)) ([55e46c4](https://github.com/Hzxon/webchat/commit/55e46c4adccdd246c3abbd20f28d8c03dd3d3de1))

## [0.6.0](https://github.com/Hzxon/webchat/compare/v0.5.0...v0.6.0) (2026-11-06)


### Features

* **agent:** Run several cards at once ([#130](https://github.com/Hzxon/webchat/issues/130)) ([bafa605](https://github.com/Hzxon/webchat/commit/bafa60566a6650944dfa61472664ee0d8f3f3662))
* **agent:** Serve all repos from one window ([#131](https://github.com/Hzxon/webchat/issues/131)) ([eb0bf4b](https://github.com/Hzxon/webchat/commit/eb0bf4b6bebf201a356999fbbda1e09f02c162be))
* **agents:** List the agent pane by project ([#132](https://github.com/Hzxon/webchat/issues/132)) ([02b6773](https://github.com/Hzxon/webchat/commit/02b67730efce6915762317e09060db7d29c75c6b))


### Bug Fixes

* **agent:** Unwatch drafts the pane cannot show ([#127](https://github.com/Hzxon/webchat/issues/127)) ([d20d9d8](https://github.com/Hzxon/webchat/commit/d20d9d84b754471c38f7b8288edbba8f8b83a9de))

## [0.5.0](https://github.com/Hzxon/webchat/compare/v0.4.0...v0.5.0) (2026-11-06)


### Features

* **agent:** Add a sandboxed background Claude ([#114](https://github.com/Hzxon/webchat/issues/114)) ([395d0ed](https://github.com/Hzxon/webchat/commit/395d0ed7820eafa72008f664999a8bf0b3201750))
* **agent:** Answer prompts in the owner's chat ([#119](https://github.com/Hzxon/webchat/issues/119)) ([e47757d](https://github.com/Hzxon/webchat/commit/e47757df7522f062ec27075441eec527f8dfd27e))
* **agent:** Draft board cards from the pane ([#121](https://github.com/Hzxon/webchat/issues/121)) ([b76efec](https://github.com/Hzxon/webchat/commit/b76efecbb9bf11aa3796e8818e31d00e43f2dc12))
* **agent:** Run board cards from the pane ([#122](https://github.com/Hzxon/webchat/issues/122)) ([06dad3e](https://github.com/Hzxon/webchat/commit/06dad3e89d9f3d1a035957f02a1e1ab48fe81300))
* **agent:** Run cards in a background Claude ([#117](https://github.com/Hzxon/webchat/issues/117)) ([3cc8be1](https://github.com/Hzxon/webchat/commit/3cc8be1edf05d6318fa1c0ddf56d9ac3de485f3f))
* **client:** Add the Coding agents pane ([#120](https://github.com/Hzxon/webchat/issues/120)) ([d944faa](https://github.com/Hzxon/webchat/commit/d944faaaf709ec2fdff852912d86649f07bbd8ba))
* **projects:** Let the owner delete a channel ([#110](https://github.com/Hzxon/webchat/issues/110)) ([963e270](https://github.com/Hzxon/webchat/commit/963e270bd0e1ca90e2eb01d8898472cee4547bf6))


### Bug Fixes

* **agent:** Check in only from WebChat sessions ([#113](https://github.com/Hzxon/webchat/issues/113)) ([80235aa](https://github.com/Hzxon/webchat/commit/80235aa63e2cff595534f6055eb91ad92902d72e))
* **agent:** Keep a card's model from the secrets ([#118](https://github.com/Hzxon/webchat/issues/118)) ([d89209f](https://github.com/Hzxon/webchat/commit/d89209fda6c437983c2feb0f64e8377fd6ae7837))
* **agent:** Refuse a second run of a running card ([#115](https://github.com/Hzxon/webchat/issues/115)) ([1a36ad5](https://github.com/Hzxon/webchat/commit/1a36ad53b8497dffa2a500472cfc9bad350f210b))
* **agent:** Run cards only where a monitor listens ([#108](https://github.com/Hzxon/webchat/issues/108)) ([4b03832](https://github.com/Hzxon/webchat/commit/4b0383273caffe5f993c7e1958aaa7e441ddbff7))
* **board:** Show run state and stop repeat runs ([#116](https://github.com/Hzxon/webchat/issues/116)) ([406dda0](https://github.com/Hzxon/webchat/commit/406dda0ed46fb5df846bc3e10d0069027f5fcfd2))

## [0.4.0](https://github.com/Hzxon/webchat/compare/v0.3.0...v0.4.0) (2026-11-05)


### Features

* **agent:** Carry the address in the pairing code ([#101](https://github.com/Hzxon/webchat/issues/101)) ([d258016](https://github.com/Hzxon/webchat/commit/d258016175742c5389e68308fcfb27a5f9cbf192))
* **agent:** Let the owner remove an agent ([#105](https://github.com/Hzxon/webchat/issues/105)) ([ada5740](https://github.com/Hzxon/webchat/commit/ada574090b5e5729b14c2c8b7a3c762a18113fcb))
* **agent:** Take runs in every open repository ([#104](https://github.com/Hzxon/webchat/issues/104)) ([761f4ae](https://github.com/Hzxon/webchat/commit/761f4ae46dc9d8a43f711861431c007bcdcc841d))


### Bug Fixes

* **agent:** Accept plain http on .localhost hosts ([#106](https://github.com/Hzxon/webchat/issues/106)) ([fbdf742](https://github.com/Hzxon/webchat/commit/fbdf742f67fc26fdd53cb647a36bab23a85abc23))

## [0.3.0](https://github.com/Hzxon/webchat/compare/v0.2.0...v0.3.0) (2026-11-05)


### ⚠ BREAKING CHANGES

* **agent:** npm run agent -- signup and login are gone, and the API ignores owner at sign-up and sign-in. Pair a new agent with npm run agent -- pair; an existing one keeps running with watch.
* **agent:** `npm run agent -- allow` is gone. signup and login take the owner's username as their last argument, and an existing agent must sign in again with it before its play button shows.

### Features

* **agent:** Add a headless client for the agent ([0473e2e](https://github.com/Hzxon/webchat/commit/0473e2eea8a0ad25ef18776f17461222a63d9980))
* **agent:** Add a headless client, R-027 step 1 ([#85](https://github.com/Hzxon/webchat/issues/85)) ([ce6a991](https://github.com/Hzxon/webchat/commit/ce6a991f5e5feca70322e28e10f4e7f0af0fe109))
* **agent:** Add Codex and Hermes adapters ([#89](https://github.com/Hzxon/webchat/issues/89)) ([9a2d622](https://github.com/Hzxon/webchat/commit/9a2d622ac81810db94a1a9c2e797c4ce296bbada))
* **agent:** Add run requests and the card menu ([392be45](https://github.com/Hzxon/webchat/commit/392be451e88e16b434ab0a90fcb6d975661e6e82))
* **agent:** Add run requests and the card menu ([#86](https://github.com/Hzxon/webchat/issues/86)) ([0ccae2a](https://github.com/Hzxon/webchat/commit/0ccae2aa1465f969460ebe10b117150abd946441))
* **agent:** Offer only idle agents on a card ([bb32ddf](https://github.com/Hzxon/webchat/commit/bb32ddff139635c838068e86dd3291039e8335b6))
* **agent:** Offer only idle agents on a card ([9a84ef9](https://github.com/Hzxon/webchat/commit/9a84ef9dd4c83cd74b88c431516988caa32b735e))
* **agent:** Run cards from a Claude Code plugin ([#100](https://github.com/Hzxon/webchat/issues/100)) ([29792d7](https://github.com/Hzxon/webchat/commit/29792d7a1161397f1ab0c3f484a4c10fabc221db))
* **agent:** Run cards with Claude Code ([a63124c](https://github.com/Hzxon/webchat/commit/a63124c0a89dafe423ffc26fed0203c99cb6a523))
* **agent:** Run cards with Claude Code ([#87](https://github.com/Hzxon/webchat/issues/87)) ([5f6ff97](https://github.com/Hzxon/webchat/commit/5f6ff976d126cb03e5a4320a24dd12e4982ce8b1))
* **auth:** Allow one account per device ([#71](https://github.com/Hzxon/webchat/issues/71)) ([98ea5c8](https://github.com/Hzxon/webchat/commit/98ea5c8839535d0fe0ae6128345d1ca212fb55c4))
* **auth:** Delete an account from the sidebar ([#94](https://github.com/Hzxon/webchat/issues/94)) ([32f6f76](https://github.com/Hzxon/webchat/commit/32f6f76e9add32aa65757fa19e25b240a2a080e2))
* **docs:** Add a menu of doc actions to its row ([#80](https://github.com/Hzxon/webchat/issues/80)) ([8e74d62](https://github.com/Hzxon/webchat/commit/8e74d629e8ef866214e3e4d5de864ea5c8420c58))
* **projects:** Add a board of decisions and ideas ([#75](https://github.com/Hzxon/webchat/issues/75)) ([42ba8e0](https://github.com/Hzxon/webchat/commit/42ba8e0aefcc588c5c3e5194d197773fd56460e0))
* **projects:** Add shared Markdown docs ([#73](https://github.com/Hzxon/webchat/issues/73)) ([32ceaf2](https://github.com/Hzxon/webchat/commit/32ceaf2a5c273bdd771bf30de26cefb4a918dc91))
* **ui:** Show messages as a linear feed ([#78](https://github.com/Hzxon/webchat/issues/78)) ([2eb4710](https://github.com/Hzxon/webchat/commit/2eb4710536aa0dbb7c86510f5cc190e9adefad7a))
* **ui:** Use a work-tool palette and type ([#77](https://github.com/Hzxon/webchat/issues/77)) ([a4ae053](https://github.com/Hzxon/webchat/commit/a4ae053ffcb5a0e83e50ca95ae392f0f6de8acdc))


### Bug Fixes

* **agent:** Fail runs a daemon restart cut short ([#96](https://github.com/Hzxon/webchat/issues/96)) ([e7d7700](https://github.com/Hzxon/webchat/commit/e7d77002aeb452d574f07a062b4feff51d8c6221))
* **agent:** Resolve busy flag merge conflict ([a53d1fe](https://github.com/Hzxon/webchat/commit/a53d1fe3e8279de1b9e9f7a8408a3b5f2a7168f0))
* **agent:** Run any card the agent's owner picks ([#95](https://github.com/Hzxon/webchat/issues/95)) ([7c4a206](https://github.com/Hzxon/webchat/commit/7c4a206780e6314933f6b2d03c79ca2e61dd1afa))
* **agent:** Run only cards allowed people wrote ([#92](https://github.com/Hzxon/webchat/issues/92)) ([8d06b2a](https://github.com/Hzxon/webchat/commit/8d06b2ab0faff23cdcc757767232ee5076df84cc))
* **agent:** Set the agent flag at sign-in too ([#91](https://github.com/Hzxon/webchat/issues/91)) ([1ce5f52](https://github.com/Hzxon/webchat/commit/1ce5f5231130e46f643a6d09306471890733a123))
* **projects:** Add card delete and align the heads ([#79](https://github.com/Hzxon/webchat/issues/79)) ([0c22a36](https://github.com/Hzxon/webchat/commit/0c22a36d037bbdadf8362a7fa037bbc0f123e2c9))


### Reverts

* Show messages as bubbles again, not a feed ([#81](https://github.com/Hzxon/webchat/issues/81)) ([0691d08](https://github.com/Hzxon/webchat/commit/0691d08fae6cb8073a628bff0d75e97fdc2c4107))

## [0.2.0](https://github.com/Hzxon/webchat/compare/v0.1.1...v0.2.0) (2026-11-03)


### Features

* **github:** Name an organization hiding pulls ([#34](https://github.com/Hzxon/webchat/issues/34)) ([fcf6c82](https://github.com/Hzxon/webchat/commit/fcf6c82c423d6595bae6c40f6156d325ab6369ea))
* **push:** Ring urgent messages like an alarm ([#69](https://github.com/Hzxon/webchat/issues/69)) ([3aafd43](https://github.com/Hzxon/webchat/commit/3aafd43473f078fb169e34e645f0fe8573deb340))


### Bug Fixes

* **auth:** Count only failed sign-ins in the limit ([#52](https://github.com/Hzxon/webchat/issues/52)) ([4038758](https://github.com/Hzxon/webchat/commit/4038758b13e98343b3cccc941af492871c59bbb8))
* **auth:** Forget keys when a session expired ([#56](https://github.com/Hzxon/webchat/issues/56)) ([c9dd46c](https://github.com/Hzxon/webchat/commit/c9dd46c98246bba35a70f3355ef9dd03fad3b6e6))
* **chat:** Alert for a missed urgent message ([#65](https://github.com/Hzxon/webchat/issues/65)) ([c801d07](https://github.com/Hzxon/webchat/commit/c801d07b9dd5fd3ea600bf1780059d5f0c264a45))
* **chat:** Send a chat's messages one at a time ([#53](https://github.com/Hzxon/webchat/issues/53)) ([f642a28](https://github.com/Hzxon/webchat/commit/f642a284e8cf0ac786a7093bfb8ea5ca61d7e7ea))
* **chat:** Store a retried send once ([#35](https://github.com/Hzxon/webchat/issues/35)) ([6ba0940](https://github.com/Hzxon/webchat/commit/6ba09400654208b3075f34d89f3109b601221dbe))
* **chat:** Time out requests that never end ([#61](https://github.com/Hzxon/webchat/issues/61)) ([232b494](https://github.com/Hzxon/webchat/commit/232b494a92f7d190876685e6c99b604ece4aa933))
* **db:** Honor sslmode=disable in DATABASE_URL ([#46](https://github.com/Hzxon/webchat/issues/46)) ([bd52144](https://github.com/Hzxon/webchat/commit/bd52144c0ecce685e6b77dd9a440f4897f5c387c))
* **db:** Skip TLS for the IPv6 loopback address ([#63](https://github.com/Hzxon/webchat/issues/63)) ([f03825b](https://github.com/Hzxon/webchat/commit/f03825beb222b5f94524aff62768bad82c8c6505))
* **e2ee:** Open held messages after a key check ([#42](https://github.com/Hzxon/webchat/issues/42)) ([9744ce1](https://github.com/Hzxon/webchat/commit/9744ce1e327edf565a6e8ce1d5e7eaa49a093749))
* **e2ee:** Pad message content to fixed sizes ([#33](https://github.com/Hzxon/webchat/issues/33)) ([156be90](https://github.com/Hzxon/webchat/commit/156be902018f75161dd4f46b4409edc776295264))
* **e2ee:** Refuse duplicate ids in key lists ([#62](https://github.com/Hzxon/webchat/issues/62)) ([3d59d04](https://github.com/Hzxon/webchat/commit/3d59d04a8f32d727c4c1a6ff79f40c3d76a1cd5a))
* **e2ee:** Take the group lock for its first key ([#50](https://github.com/Hzxon/webchat/issues/50)) ([7287e9b](https://github.com/Hzxon/webchat/commit/7287e9b6056736a3bef503304df81b9915ba9e10))
* **e2ee:** Trust nothing from unchecked keys ([#31](https://github.com/Hzxon/webchat/issues/31)) ([6585807](https://github.com/Hzxon/webchat/commit/6585807a2db0b98075a9341639712e9e4e878845))
* **projects:** Share one channel name rule ([#51](https://github.com/Hzxon/webchat/issues/51)) ([b69d9b9](https://github.com/Hzxon/webchat/commit/b69d9b9bfed985679b966b186d324635ac9d0c82))
* **projects:** Wrap long names in the preview ([#59](https://github.com/Hzxon/webchat/issues/59)) ([7d94605](https://github.com/Hzxon/webchat/commit/7d94605fb63151993106e386c7ab177c80645a25))
* **push:** Delete the endpoint a worker replaced ([#60](https://github.com/Hzxon/webchat/issues/60)) ([679d8fc](https://github.com/Hzxon/webchat/commit/679d8fc876f1674748f9f1cbf86664aab7adcbad))
* **push:** Drop a subscription with bad keys ([#43](https://github.com/Hzxon/webchat/issues/43)) ([4cadbd6](https://github.com/Hzxon/webchat/commit/4cadbd6c19c44275a5d50d4216642687163e6878))
* **push:** Hide the enable button on old iOS ([#57](https://github.com/Hzxon/webchat/issues/57)) ([6600469](https://github.com/Hzxon/webchat/commit/66004697f33b7b5bbf6da415a85eb5022ca114df))
* **push:** Keep a reaction from replacing an alert ([#45](https://github.com/Hzxon/webchat/issues/45)) ([95cbfd7](https://github.com/Hzxon/webchat/commit/95cbfd7c0504210a04f95ad11b8a9c19b52cdd43))
* **push:** Say iOS 16.4 is needed on older iPhones ([#48](https://github.com/Hzxon/webchat/issues/48)) ([8aebc06](https://github.com/Hzxon/webchat/commit/8aebc06da7fdecc894b24a3974cdf37c79dbf8cd))
* **push:** Tell pages of a replaced subscription ([#49](https://github.com/Hzxon/webchat/issues/49)) ([670fba5](https://github.com/Hzxon/webchat/commit/670fba531ad71c91497d889cc2e7e6a189fd9f74))
* **push:** Unsubscribe when the session expires ([#47](https://github.com/Hzxon/webchat/issues/47)) ([27ed7c9](https://github.com/Hzxon/webchat/commit/27ed7c9fd0641ebd7f771a5ce4a9ff5446ca33bb))
* Reload tabs only when the page changes ([#66](https://github.com/Hzxon/webchat/issues/66)) ([be4f5a5](https://github.com/Hzxon/webchat/commit/be4f5a5f7d59d22334f862dd4feb2239b1967973))
* **sync:** Drop a sync answer older than an edit ([#44](https://github.com/Hzxon/webchat/issues/44)) ([6425339](https://github.com/Hzxon/webchat/commit/642533923d20219340375b14e1a38720f3988949))
* **ui:** Fit the chat to the phone's width ([#70](https://github.com/Hzxon/webchat/issues/70)) ([018f61a](https://github.com/Hzxon/webchat/commit/018f61a23e5ecc6aaa7681d6bdb8080e38011730))
* **ui:** Wrap long names in dialog titles ([#67](https://github.com/Hzxon/webchat/issues/67)) ([3e16af2](https://github.com/Hzxon/webchat/commit/3e16af2e6549eaff40fad380b41532bfba53ee44))

## [0.1.1](https://github.com/Hzxon/webchat/compare/v0.1.0...v0.1.1) (2026-11-02)


### Bug Fixes

* **client:** Reject a 2xx answer that breaks off ([#27](https://github.com/Hzxon/webchat/issues/27)) ([c75767b](https://github.com/Hzxon/webchat/commit/c75767b7ae2d3383632529af2e46d3dcdf60c90a))
* **github:** Alert with every tab closed ([#29](https://github.com/Hzxon/webchat/issues/29)) ([2f455b1](https://github.com/Hzxon/webchat/commit/2f455b12e53d77571d16cc433bae9687843b013d))

## 0.1.0 (2026-11-02)


### ⚠ BREAKING CHANGES

* Register and login take a login key derived in the browser instead of the password, and messages must be sent encrypted. Existing accounts upgrade once by entering their password.

### Features

* Add end-to-end message encryption ([10ba6d8](https://github.com/Hzxon/webchat/commit/10ba6d85ebbf758e0a88b46a723ad0bb266294eb))
* Add GitHub connector for pull requests ([#1](https://github.com/Hzxon/webchat/issues/1)) ([1d71a9d](https://github.com/Hzxon/webchat/commit/1d71a9de7a777a7c163c2230edecafab71a2f9b7))
* Add project and group owner controls ([#4](https://github.com/Hzxon/webchat/issues/4)) ([5e70ead](https://github.com/Hzxon/webchat/commit/5e70ead369b523f52a9e164e9f20d0da0176ac17))
* Add projects, replies and reactions ([#2](https://github.com/Hzxon/webchat/issues/2)) ([806dab9](https://github.com/Hzxon/webchat/commit/806dab93fb7e0f9f7f651480c60c076a38fbe435))
* Add web chat with push notifications ([74d53ff](https://github.com/Hzxon/webchat/commit/74d53ff32c74955e2bca310f375242b77bafeecc))
* **github:** Link repositories with a GitHub App ([#17](https://github.com/Hzxon/webchat/issues/17)) ([de431bb](https://github.com/Hzxon/webchat/commit/de431bb3f3bc24bd954c43f2cb76677bd0841b1d))
* **github:** Share a pull request into a chat ([#8](https://github.com/Hzxon/webchat/issues/8)) ([c7cff12](https://github.com/Hzxon/webchat/commit/c7cff1272b4b5dd85d4387b5c35e7f42d3743a1b))
* **github:** Share new pull requests in projects ([#14](https://github.com/Hzxon/webchat/issues/14)) ([186e2bf](https://github.com/Hzxon/webchat/commit/186e2bf06f1d953be3506474e57c2c8f24cb5075))
* Let any member add people to a group ([#10](https://github.com/Hzxon/webchat/issues/10)) ([12586ac](https://github.com/Hzxon/webchat/commit/12586ac7a26b611587f2e94248f87b9624403b49))
* **push:** Alert iPhones on iOS 15 through Bark ([#23](https://github.com/Hzxon/webchat/issues/23)) ([fd3210b](https://github.com/Hzxon/webchat/commit/fd3210bee10969089ae2667511d429920a5055c6))
* Rotate keys on removal and let people leave ([#13](https://github.com/Hzxon/webchat/issues/13)) ([df1e3ad](https://github.com/Hzxon/webchat/commit/df1e3ad2f50491057b6a2af868b9da8224ea55a7))


### Bug Fixes

* **api:** Read the query string without url.parse ([d4083df](https://github.com/Hzxon/webchat/commit/d4083df35c739d2adcc397a9991fbed2c0617aba))
* Close 15 bugs from a review of main ([#15](https://github.com/Hzxon/webchat/issues/15)) ([643ba6f](https://github.com/Hzxon/webchat/commit/643ba6f6165024c6d9c18437913cf84ab78e4e91))
* Close known issues K-1 to K-4 ([#6](https://github.com/Hzxon/webchat/issues/6)) ([6618f27](https://github.com/Hzxon/webchat/commit/6618f2712d9413fb55917e78fc6088e025373455))
* Keep drafts and unsent messages on the device ([#19](https://github.com/Hzxon/webchat/issues/19)) ([e214fbe](https://github.com/Hzxon/webchat/commit/e214fbea6194903a17d99041e566db49e91d056c))
* Keep tabs on the account the browser uses ([b75d690](https://github.com/Hzxon/webchat/commit/b75d690aab4a0f6aed94b9cdbe462ab600ab3d35))
* Keep the chat header above the iOS keyboard ([#21](https://github.com/Hzxon/webchat/issues/21)) ([aeee998](https://github.com/Hzxon/webchat/commit/aeee998af5563715dd020ed35ce98f8d707998b5))
* Keep the open chat when a deploy reloads ([#18](https://github.com/Hzxon/webchat/issues/18)) ([c38dc14](https://github.com/Hzxon/webchat/commit/c38dc14fa4546f3374536849fbbc126095e438e7))
* Stop the page sliding as the keyboard opens ([#22](https://github.com/Hzxon/webchat/issues/22)) ([b0e866b](https://github.com/Hzxon/webchat/commit/b0e866b839f3f679539cffc03e9e57815f1a1572))
* Support phone layout responsive on iOS before 16.4 ([#20](https://github.com/Hzxon/webchat/issues/20)) ([1cb1d9f](https://github.com/Hzxon/webchat/commit/1cb1d9f6cefa7ad6de2dc9d08f8132fc91c1dd2c))
