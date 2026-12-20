import { segment } from "./forms.js";
import { redact } from "./client.js";
export function planFor(repositories, recipe) {
  if (
    !repositories.length ||
    repositories.length > 20 ||
    !recipe.length ||
    recipe.length > 20
  )
    throw Error("Choose 1–20 repositories and add 1–20 steps.");
  return repositories.flatMap((name) => {
    const repo = name.split("/").map(segment).join("/");
    if (repo.split("/").length !== 2) throw Error("Invalid repository");
    const base = "/repos/" + repo;
    return recipe.map(({ action, argument, condition }) => {
      const value = argument.replaceAll("{repo}", name);
      if (redact(value) !== value)
        throw Error("Remove credentials from inputs");
      const common = { name, action, condition, method: "GET" };
      switch (action) {
        case "Repository details":
          return { ...common, path: base };
        case "Open issues":
          return { ...common, path: base + "/issues?state=open&per_page=100" };
        case "Latest run":
          return { ...common, path: base + "/actions/runs?per_page=1" };
        case "Pages status":
          return { ...common, path: base + "/pages" };
        case "Create issue":
          if (!value.trim()) throw Error("Supply an issue title");
          return {
            ...common,
            path: base + "/issues",
            method: "POST",
            body: { title: value },
          };
        case "Update description":
          return {
            ...common,
            path: base,
            method: "PATCH",
            body: { description: value },
          };
        case "Request Pages build":
          return { ...common, path: base + "/pages/builds", method: "POST" };
        default:
          throw Error("Unknown operation");
      }
    });
  });
}
