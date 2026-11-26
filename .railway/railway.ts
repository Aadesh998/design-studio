import { defineRailway, project, service } from "railway/iac";
// This repository manages only its own resources in the environment. Other
// repositories export their own partial name.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "design-studio";
export default defineRailway(() => {
  const designStudio = service("design-studio", {
    build: { buildEnvironment: "V3", builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    healthcheck: "/api/health",
    healthcheckTimeout: 60,
    replicas: { "us-east4-eqdc4a": 1 },
    domains: ["conectdesk.si"],
  });

  return project("design-studio", {
    variables: { managed: false },
    resources: [designStudio],
  });
});
