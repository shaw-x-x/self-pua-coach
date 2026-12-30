; 卸载行为：默认保留用户数据（%APPDATA%\自我PUA督学）；交互式卸载时询问是否同时删除学习数据与配置
; 已写入 Obsidian 仓库的掌握度台账属于用户知识库，不在此处删除
!macro customUnInstall
  ${ifNot} ${isUpdated}
    IfSilent spua_skip_data_prompt
    MessageBox MB_YESNO|MB_ICONQUESTION "是否同时删除学习数据与配置？$\r$\n$\r$\n选择「否」将保留学习数据、模型设置与 Obsidian 仓库路径，重新安装后可继续使用。$\r$\n已写入 Obsidian 仓库的掌握度台账不会被删除。" IDNO spua_skip_data_prompt
    RMDir /r "$APPDATA\自我PUA督学"
    RMDir /r "$APPDATA\self-pua-coach"
    spua_skip_data_prompt:
  ${endIf}
!macroend
