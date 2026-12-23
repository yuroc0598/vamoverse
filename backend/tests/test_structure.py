import ast
import re
import sys
import tokenize
import tomllib
from collections import Counter, defaultdict
from importlib.metadata import packages_distributions
from pathlib import Path

APP = Path(__file__).parent.parent / "app"
GENERATED = {"app/shared/wording.py"}
SQL = re.compile(r"\s*(SELECT\s|INSERT INTO\s|UPDATE \w+ (AS \w+ |\w+ )?SET\s|DELETE FROM\s|WITH \w+ AS\s)")


def _name(path: Path) -> str:
    return ".".join(path.relative_to(APP.parent).with_suffix("").parts).removesuffix(".__init__")


FILES = {_name(path): path for path in APP.rglob("*.py")}


def _imports(path: Path) -> set[str]:
    found: set[str] = set()

    def walk(nodes: list[ast.stmt]) -> None:
        for node in nodes:
            if isinstance(node, ast.If) and "TYPE_CHECKING" in ast.dump(node.test):
                continue
            if isinstance(node, ast.ImportFrom) and node.module and node.module.startswith("app"):
                found.update(f"{node.module}.{item.name}" if f"{node.module}.{item.name}" in FILES else node.module for item in node.names)
            elif isinstance(node, ast.Import):
                found.update(item.name for item in node.names if item.name.startswith("app"))
            for part in ("body", "orelse", "finalbody"):
                walk([child for child in getattr(node, part, []) if isinstance(child, ast.stmt)])

    walk(ast.parse(path.read_text()).body)
    return found & set(FILES)


def test_no_file_depends_on_itself_through_others() -> None:
    graph = {name: _imports(path) - {name} for name, path in FILES.items()}
    state: dict[str, int] = {}

    def visit(name: str, trail: list[str]) -> None:
        if state.get(name) == 2:
            return
        assert state.get(name) != 1, "import circle: " + " -> ".join([*trail[trail.index(name) :], name])
        state[name] = 1
        for other in sorted(graph[name]):
            visit(other, [*trail, name])
        state[name] = 2

    for name in sorted(graph):
        visit(name, [])


ABOVE = {"api": 4, "router": 4, "routers": 4, "inputs": 3, "service": 2, "repo": 1, "schemas": 0, "shared": 0, "core": 0}
COMMANDS = 4


def _layer(name: str) -> int | None:
    parts = name.split(".")[1:]
    if parts and parts[0] == "domains":
        inner = parts[2] if len(parts) > 2 else ""
        return COMMANDS if inner.endswith("commands") else ABOVE.get(inner)
    return ABOVE.get(parts[0]) if parts else None


def test_layers_only_look_down() -> None:
    wrong = []
    for name, path in FILES.items():
        mine = _layer(name)
        wrong += [f"{name} imports {other}" for other in _imports(path) if mine is not None and (theirs := _layer(other)) is not None and theirs > mine]
    assert not wrong, "\n".join(sorted(wrong))


def test_files_stay_short() -> None:
    long = {str(path.relative_to(APP.parent)): count for path in FILES.values() if (count := len(path.read_text().splitlines())) > 400}
    assert not {name: count for name, count in long.items() if name not in GENERATED and not name.endswith("/types.py")}


FUNCTIONS = [
    (path.relative_to(APP.parent), node)
    for path in FILES.values()
    for node in ast.walk(ast.parse(path.read_text()))
    if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef)
]


def _lines(node: ast.FunctionDef | ast.AsyncFunctionDef) -> int:
    return (node.end_lineno or 0) - node.lineno + 1


def test_functions_stay_short() -> None:
    long = [f"{path}:{node.name} has {_lines(node)} lines" for path, node in FUNCTIONS if _lines(node) > 80]
    assert not long, "\n".join(long)


def test_no_function_exists_twice() -> None:
    same: dict[str, set[str]] = defaultdict(set)
    for path, node in FUNCTIONS:
        if _lines(node) > 2:
            same[ast.dump(node.args) + "".join(map(ast.dump, node.body))].add(f"{path}:{node.name}")
    twice = [" = ".join(sorted(places)) for places in same.values() if len(places) > 1]
    assert not twice, "\n".join(twice)


def test_everything_is_used() -> None:
    root = APP.parent.parent
    readers = [*APP.rglob("*.py"), *(APP.parent / "tests").rglob("*.py"), *(root / "tests" / "backend").rglob("*.ts"), *(root / "scripts").glob("*.ts")]
    words = Counter(word for path in readers for word in re.findall(r"\w+", path.read_text()))
    unused = []
    for path in FILES.values():
        for node in ast.parse(path.read_text()).body:
            names = [target.id for target in node.targets if isinstance(target, ast.Name)] if isinstance(node, ast.Assign) else [getattr(node, "name", "")]
            unused += [f"{path.relative_to(APP.parent)}:{name}" for name in names if name and words[name] == 1 and not getattr(node, "decorator_list", None)]
    assert not unused, "\n".join(unused)


def test_sql_lives_in_repo_files() -> None:
    offenders = []
    for path in FILES.values():
        parts = path.relative_to(APP).parts
        if parts[0] != "domains" or "repo" in parts:
            continue
        for node in ast.walk(ast.parse(path.read_text())):
            if isinstance(node, ast.Constant) and isinstance(node.value, str) and SQL.match(node.value):
                offenders.append(f"{path.relative_to(APP.parent)}:{node.lineno}")
    assert not offenders


RUN_COMMAND_FREE = {
    "app/api/commands.py",
    "app/main.py",
}


def test_no_app_commands_imports_outside_command_layer() -> None:
    bad = []
    for path in FILES.values():
        rel = str(path.relative_to(APP.parent))
        if rel in RUN_COMMAND_FREE:
            continue
        parts = path.relative_to(APP).parts
        if parts[0] == "testing" or "commands" in parts or "command" in parts[-1]:
            continue
        for node in ast.walk(ast.parse(path.read_text())):
            if not isinstance(node, ast.ImportFrom) or not node.module or not node.module.startswith("app.commands"):
                continue
            if node.module == "app.commands.input_errors":
                continue
            bad.append(f"{rel}:{node.lineno}")
    assert not bad, "\n".join(sorted(bad))


TRAPS = {
    "round": "numbers.round_half_up rounds like JavaScript",
    ".strip": "text.trim cuts the same characters as JavaScript",
    ".split": "text.split_words splits at the same characters as JavaScript",
    "datetime.now": "clock.now can be set by tests",
    "time.time": "clock.now can be set by tests",
    "import_module": "import at the top of the file",
}


def _trap(node: ast.Call) -> str | None:
    if isinstance(node.func, ast.Name):
        return node.func.id if node.func.id in TRAPS else None
    if not isinstance(node.func, ast.Attribute):
        return None
    if node.func.attr in ("strip", "split") and not node.args and not node.keywords:
        return f".{node.func.attr}"
    owner = node.func.value.id if isinstance(node.func.value, ast.Name) else ""
    return f"{owner}.{node.func.attr}" if f"{owner}.{node.func.attr}" in TRAPS else None


def test_the_code_speaks_for_itself() -> None:
    said = []
    for path in [*APP.rglob("*.py"), *Path(__file__).parent.rglob("*.py")]:
        with tokenize.open(path) as source:
            remarks = [token for token in tokenize.generate_tokens(source.readline) if token.type == tokenize.COMMENT]
        said += [f"{path.name}:{token.start[0]}" for token in remarks if not re.match(r"#\s*(type|noqa|pyright|fmt)\b", token.string)]
        kinds = (ast.Module, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)
        said += [
            f"{path.name}: {ast.get_docstring(node)}" for node in ast.walk(ast.parse(path.read_text())) if isinstance(node, kinds) and ast.get_docstring(node)
        ]
    assert not said


COMES_WITH = {"starlette": "fastapi", "pydantic_core": "pydantic"}


def _packages(path: Path) -> set[str]:
    nodes = list(ast.walk(ast.parse(path.read_text())))
    names = {name.name for node in nodes if isinstance(node, ast.Import) for name in node.names}
    names |= {node.module for node in nodes if isinstance(node, ast.ImportFrom) and node.module}
    return {name.split(".")[0] for name in names} - {"app"} - sys.stdlib_module_names


def test_every_package_is_declared() -> None:
    project = tomllib.loads((APP.parent / "pyproject.toml").read_text())["project"]
    declared = {re.split(r"[\[=>]", line)[0].lower() for line in project["dependencies"]}
    installed = packages_distributions()
    used = {name for path in FILES.values() if "testing" not in path.parts for name in _packages(path)}
    missing = [name for name in used if not {found.lower().replace("_", "-") for found in installed[COMES_WITH.get(name, name)]} & declared]
    assert not missing
