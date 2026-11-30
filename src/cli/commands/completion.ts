export const COMPLETION_SHELLS = [
  "bash",
  "zsh",
  "powershell",
  "fish",
] as const;

export type CompletionShell = (typeof COMPLETION_SHELLS)[number];

export interface ParsedCompletionCommand {
  kind: "completion";
  shell: CompletionShell;
}

const SUBCOMMANDS = [
  "send",
  "receive",
  "dropbox",
  "transfers",
  "burn",
  "audit",
  "receipt",
  "completion",
  "version",
] as const;

/**
 * Generates zero-dependency shell completion scripts for the gateward CLI.
 */
export function generateCompletionScript(shell: CompletionShell): string {
  switch (shell) {
    case "bash":
      return [
        "# gateward bash completion",
        "_gateward_completions() {",
        "  local cur prev",
        "  COMPREPLY=()",
        '  cur="${COMP_WORDS[COMP_CWORD]}"',
        '  prev="${COMP_WORDS[COMP_CWORD-1]}"',
        "",
        "  if [[ ${COMP_CWORD} -eq 1 ]]; then",
        `    COMPREPLY=( $(compgen -W "${SUBCOMMANDS.join(" ")} --help --version" -- "$cur") )`,
        "    return 0",
        "  fi",
        "",
        '  case "${COMP_WORDS[1]}" in',
        "    send)",
        '      COMPREPLY=( $(compgen -W "--burn --burn-after-view --max-downloads --available-at --pin --ttl --api-key --server --stdin --json" -f -d -- "$cur") )',
        "      ;;",
        "    receive)",
        '      COMPREPLY=( $(compgen -W "--pin --out --stdout" -- "$cur") )',
        "      ;;",
        "    dropbox)",
        "      if [[ ${COMP_CWORD} -eq 2 ]]; then",
        '        COMPREPLY=( $(compgen -W "upload" -- "$cur") )',
        "      else",
        '        COMPREPLY=( $(compgen -W "--intake --json" -f -d -- "$cur") )',
        "      fi",
        "      ;;",
        "    transfers)",
        "      if [[ ${COMP_CWORD} -eq 2 ]]; then",
        '        COMPREPLY=( $(compgen -W "list" -- "$cur") )',
        "      else",
        '        COMPREPLY=( $(compgen -W "--status --limit --api-key --server --json" -- "$cur") )',
        "      fi",
        "      ;;",
        "    burn)",
        '      COMPREPLY=( $(compgen -W "--api-key --server --json" -- "$cur") )',
        "      ;;",
        "    audit)",
        "      if [[ ${COMP_CWORD} -eq 2 ]]; then",
        '        COMPREPLY=( $(compgen -W "verify" -- "$cur") )',
        "      else",
        '        COMPREPLY=( $(compgen -W "--json" -f -- "$cur") )',
        "      fi",
        "      ;;",
        "    receipt)",
        "      if [[ ${COMP_CWORD} -eq 2 ]]; then",
        '        COMPREPLY=( $(compgen -W "verify" -- "$cur") )',
        "      else",
        '        COMPREPLY=( $(compgen -W "--pubkey --json" -f -- "$cur") )',
        "      fi",
        "      ;;",
        "    completion)",
        `      COMPREPLY=( $(compgen -W "${COMPLETION_SHELLS.join(" ")}" -- "$cur") )`,
        "      ;;",
        "    version)",
        '      COMPREPLY=( $(compgen -W "--json" -- "$cur") )',
        "      ;;",
        "  esac",
        "}",
        "complete -F _gateward_completions gateward",
        "",
      ].join("\n");

    case "zsh":
      return [
        "#compdef gateward",
        "_gateward() {",
        "  local -a subcommands",
        "  subcommands=(",
        "    'send:Encrypt a file or directory locally and upload it'",
        "    'receive:Download and decrypt a transfer URL or ID'",
        "    'dropbox:Upload encrypted files or directories to an inbound dropbox'",
        "    'transfers:Inspect your account transfer metadata'",
        "    'burn:Immediately burn an active transfer'",
        "    'audit:Verify an exported SHA-256 audit log chain offline'",
        "    'receipt:Verify an Ed25519 delivery receipt offline'",
        "    'completion:Generate shell completion scripts'",
        "    'version:Print CLI and Gateward wire protocol version'",
        "  )",
        "  if (( CURRENT == 2 )); then",
        "    _describe 'command' subcommands",
        "    return",
        "  fi",
        '  case "$words[2]" in',
        "    completion)",
        `      _values 'shell' ${COMPLETION_SHELLS.join(" ")}`,
        "      ;;",
        "    send)",
        "      _files",
        "      ;;",
        "    dropbox)",
        "      if (( CURRENT == 3 )); then _values 'action' upload; else _files; fi",
        "      ;;",
        "    transfers)",
        "      if (( CURRENT == 3 )); then _values 'action' list; fi",
        "      ;;",
        "    audit)",
        "      if (( CURRENT == 3 )); then _values 'action' verify; else _files; fi",
        "      ;;",
        "    receipt)",
        "      if (( CURRENT == 3 )); then _values 'action' verify; else _files; fi",
        "      ;;",
        "  esac",
        "}",
        "compdef _gateward gateward",
        "",
      ].join("\n");

    case "powershell":
      return [
        "# gateward PowerShell completion",
        "Register-ArgumentCompleter -Native -CommandName gateward -ScriptBlock {",
        "  param($wordToComplete, $commandAst, $cursorPosition)",
        "  $tokens = $commandAst.CommandElements | ForEach-Object { $_.Extent.Text }",
        `  $subcommands = @(${SUBCOMMANDS.map((s) => `'${s}'`).join(", ")})`,
        `  $shells = @(${COMPLETION_SHELLS.map((s) => `'${s}'`).join(", ")})`,
        "  if ($tokens.Count -le 2) {",
        '    $subcommands | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object {',
        "      [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_)",
        "    }",
        "    return",
        "  }",
        "  if ($tokens[1] -eq 'completion') {",
        '    $shells | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object {',
        "      [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_)",
        "    }",
        "    return",
        "  }",
        "  if ($tokens.Count -le 3 -and ($tokens[1] -eq 'audit' -or $tokens[1] -eq 'receipt')) {",
        "    [System.Management.Automation.CompletionResult]::new('verify', 'verify', 'ParameterValue', 'verify')",
        "  }",
        "}",
        "",
      ].join("\n");

    case "fish":
      return [
        "# gateward fish completion",
        "complete -c gateward -f",
        ...SUBCOMMANDS.map(
          (cmd) =>
            `complete -c gateward -n "__fish_use_subcommand" -a "${cmd}"`,
        ),
        ...COMPLETION_SHELLS.map(
          (sh) =>
            `complete -c gateward -n "__fish_seen_subcommand_from completion" -a "${sh}"`,
        ),
        `complete -c gateward -n "__fish_seen_subcommand_from dropbox" -a "upload"`,
        `complete -c gateward -n "__fish_seen_subcommand_from transfers" -a "list"`,
        `complete -c gateward -n "__fish_seen_subcommand_from audit" -a "verify"`,
        `complete -c gateward -n "__fish_seen_subcommand_from receipt" -a "verify"`,
        `complete -c gateward -n "__fish_seen_subcommand_from send" -F`,
        "",
      ].join("\n");
  }
}

export function executeCompletionCommand(cmd: ParsedCompletionCommand): void {
  process.stdout.write(generateCompletionScript(cmd.shell));
}
