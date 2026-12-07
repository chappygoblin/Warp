; Tauri NSIS hooks (bundle > windows > nsis > installerHooks).
;
; Tokens live in the Windows Credential Manager under the `Warp` service
; (secrets.rs), not in the install directory, so a plain uninstall left the
; user signed in to Twitch after reinstalling. Clear them as part of the
; uninstall; `cmdkey /delete` silently fails when an entry is already gone.
; keyring maps <service, user> to the target name "user.service".

!macro WARP_DELETE_CREDENTIAL target
  nsExec::Exec 'cmdkey /delete:${target}'
  Pop $0
!macroend

; Targets are passed unquoted: cmdkey does not strip quotes from the target.
!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "Signing out of Twitch and YouTube"
  !insertmacro WARP_DELETE_CREDENTIAL twitch.Warp
  !insertmacro WARP_DELETE_CREDENTIAL twitch-points.Warp
  !insertmacro WARP_DELETE_CREDENTIAL twitch-web.Warp
  !insertmacro WARP_DELETE_CREDENTIAL youtube.Warp
  ; Entries moved across from the old Electron build.
  !insertmacro WARP_DELETE_CREDENTIAL twitch.MultiStream
  !insertmacro WARP_DELETE_CREDENTIAL twitch-points.MultiStream
  !insertmacro WARP_DELETE_CREDENTIAL twitch-web.MultiStream
  !insertmacro WARP_DELETE_CREDENTIAL youtube.MultiStream
!macroend
