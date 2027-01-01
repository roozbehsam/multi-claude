#!/bin/sh
# Claude Code status line for Multi Claude: hands the data to the app's bottom bar and prints nothing.
# Outside Multi Claude it does nothing. Already have a status line? Put these lines at the top of yours instead (see README).
[ -n "$MC_STATUS_FILE" ] || exit 0
cat > "$MC_STATUS_FILE.$$" && mv -f "$MC_STATUS_FILE.$$" "$MC_STATUS_FILE"
