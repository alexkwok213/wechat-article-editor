// Allows AI clients to start the bundled CLI or MCP from any working directory.
#include <mach-o/dyld.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

int main(int argc, char **argv) {
    uint32_t size = PATH_MAX;
    char executable[PATH_MAX], canonical[PATH_MAX], node[PATH_MAX], cli[PATH_MAX];
    if (_NSGetExecutablePath(executable, &size) || !realpath(executable, canonical)) {
        fputs("找不到应用内置的 CLI。\n", stderr);
        return 1;
    }
    char *basename = strrchr(canonical, '/');
    if (!basename) return 1;
    *basename = '\0';
    if (snprintf(node, sizeof(node), "%s/../Resources/runtime/bin/node", canonical) >= (int)sizeof(node) ||
        snprintf(cli, sizeof(cli), "%s/../Resources/editor/cli.mjs", canonical) >= (int)sizeof(cli)) return 1;

    char **args = calloc((size_t)argc + 2, sizeof(*args));
    if (!args) return 1;
    args[0] = node;
    args[1] = cli;
    for (int i = 1; i < argc; i++) args[i + 1] = argv[i];
    execv(node, args);
    perror("无法启动应用内置的 Node.js");
    return 1;
}
