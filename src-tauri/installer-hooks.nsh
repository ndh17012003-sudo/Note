; Tự tắt Note đang chạy trước khi cài / gỡ, để bộ cài không phải hỏi "Note is running".
!macro NSIS_HOOK_PREINSTALL
  nsExec::Exec 'taskkill /F /IM note.exe'
  Pop $0
  Sleep 300
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec 'taskkill /F /IM note.exe'
  Pop $0
  Sleep 300
!macroend
