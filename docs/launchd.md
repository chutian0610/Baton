# Manage the macOS service

`baton` runs the daemon in the foreground. `baton service install` installs and starts a macOS user-level LaunchAgent. It configures login startup and restarts the daemon after a crash.

```sh
baton service install
```

Use these commands to inspect and manage it:

```sh
baton service status
baton service start
baton service stop
baton service restart
baton service uninstall
```

The service uses the resolved `--port` and `--data` values at install time and stores them in `~/Library/LaunchAgents/com.baton.daemon.plist`. Its log is `~/Library/Logs/baton.log`. `uninstall` removes the plist and service registration; it never deletes `data.db`.

```sh
baton service uninstall
```

`install` requires a fixed port. If another healthy Baton process already uses that port, stop it before installing. The generated LaunchAgent runs the installed package's Node entry point directly.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.baton.daemon</string>

    <key>ProgramArguments</key>
    <array>
        <string>{{NODE}}</string>
        <string>{{PATH_TO_DIST_INDEX_JS}}</string>
    </array>

    <key>RunAtLoad</key>
    <true/>

    <key>KeepAlive</key>
    <true/>

    <key>ProcessType</key>
    <string>Background</string>

    <key>StandardOutPath</key>
    <string>{{HOME}}/Library/Logs/baton.log</string>
    <key>StandardErrorPath</key>
    <string>{{HOME}}/Library/Logs/baton.log</string>
</dict>
</plist>
```

Other platforms: run `baton` under your service manager of choice (systemd user unit, Windows service wrapper). The daemon is foreground-only by design; anything that supervises a foreground process works.
