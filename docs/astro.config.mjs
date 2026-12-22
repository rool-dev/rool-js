import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";

export default defineConfig({
  site: "https://docs.rool.dev",
  redirects: {
    "/sdk": "/",
    "/client-and-account": "/accounts-and-permissions/",
    "/agents-and-conversations": "/conversations/",
    "/structured-data": "/files/#structured-data",
  },
  integrations: [
    starlight({
      title: "Rool",
      logo: {
        src: "./src/assets/rool.svg",
        replacesTitle: true,
      },
      customCss: ["./src/styles/custom.css"],
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/rool-dev/rool-js",
        },
      ],
      sidebar: [
        { label: "Get started", link: "/" },
        {
          label: "Use the SDK",
          items: [
            { label: "Authentication", link: "/authentication/" },
            { label: "Accounts and permissions", link: "/accounts-and-permissions/" },
            { label: "Machines and sharing", link: "/machines-and-sharing/" },
            { label: "Machine images", link: "/machine-images/" },
            { label: "Files", link: "/files/" },
            { label: "Agents and conversations", link: "/conversations/" },
            { label: "Running commands", link: "/commands/" },
            { label: "Live updates", link: "/live-updates/" },
          ],
        },
      ],
      pagination: false,
    }),
  ],
});
