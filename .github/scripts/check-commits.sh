#!/usr/bin/env bash
# Vérifie que chaque commit de la plage <base>..<head> suit Conventional Commits.
# release-please lit ces messages pour calculer la version et rédiger le CHANGELOG.
set -euo pipefail

base="$1"
head="$2"

types='feat|fix|perf|refactor|docs|style|test|build|ci|chore|revert'
pattern="^(${types})(\([^)]+\))?!?: .+"

bad=0
while IFS= read -r line; do
    sha="${line%% *}"
    subject="${line#* }"
    # Annulation générée par git : « Revert "…" »
    if [[ "$subject" =~ $pattern || "$subject" =~ ^Revert\ \" ]]; then
        echo "ok     ${sha:0:7} $subject"
    else
        echo "::error title=Format de commit invalide::${sha:0:7} « $subject »"
        bad=$((bad + 1))
    fi
done < <(git log --no-merges --format='%H %s' "${base}..${head}")

if [ "$bad" -gt 0 ]; then
    cat <<EOF

$bad commit(s) ne respectent pas le format Conventional Commits : <type>(<portée>): <description>

  Types acceptés : ${types//|/, }
  Exemples       : fix(organize): ignorer les dossiers cachés
                   feat(rss): surveiller les nouveaux épisodes
                   feat(api)!: changement incompatible   (« ! » = version majeure)

Pour corriger : git rebase -i ${base:0:7}, choisir « reword » sur les commits concernés,
puis git push --force-with-lease.
EOF
    exit 1
fi
