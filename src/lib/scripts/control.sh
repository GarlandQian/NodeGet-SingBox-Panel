action="${NGP_ACTION:-status}"

case "$action" in
  start|restart)
    ngp_migrate_legacy_meta
    config_file=/etc/sing-box/config.json
    if ngp_root test -f "$config_file" || ngp_root test -f /etc/nodeget-singbox-panel/nodeget.json; then
      singbox_bin="$(ngp_singbox_bin)" || ngp_error missing_sing-box
      ngp_root "$singbox_bin" check -c "$config_file" || ngp_error singbox_config_rejected
    fi
    ;;
esac

case "$action" in
  start)
    ngp_service_enable sing-box
    ngp_service_start sing-box
    ;;
  restart)
    ngp_service_restart sing-box
    ;;
  stop)
    "ngp_service_$action" sing-box
    ;;
  status)
    ;;
  *)
    echo "NGP_ERROR=unknown_action_$action"
    exit 1
    ;;
esac

printf 'NGP_SERVICE_ACTIVE=%s\n' "$(ngp_service_active sing-box)"
printf 'NGP_SERVICE_ENABLED=%s\n' "$(ngp_service_enabled sing-box)"
printf 'NGP_SERVICE_MANAGER=%s\n' "$(ngp_service_manager)"
