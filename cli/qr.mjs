import chalk from "chalk";
import boxen from "boxen";
import qrcode from "qrcode-terminal";

export function showBanner() {
  const banner = boxen(
    chalk.bold.green("  G R E P Y  ") +
      "\n" +
      chalk.dim("  Multi-agent coding platform"),
    {
      padding: 1,
      margin: { top: 1, bottom: 0, left: 1, right: 1 },
      borderStyle: "round",
      borderColor: "green",
    }
  );
  console.log(banner);
}

export function showLiveBanner(publicUrl, localUrl) {
  const isPublic = publicUrl !== localUrl;

  let content = chalk.bold.green("  Grepy is live!") + "\n\n";

  if (isPublic) {
    content += chalk.white("  Public: ") + chalk.cyan.bold(publicUrl) + "\n";
  }
  content += chalk.white("  Local:  ") + chalk.cyan(localUrl) + "\n";

  if (isPublic) {
    content += "\n";
    // Generate QR code synchronously to string
    qrcode.generate(publicUrl, { small: true }, (qr) => {
      const fullContent =
        content +
        qr
          .split("\n")
          .map((l) => "  " + l)
          .join("\n") +
        "\n\n" +
        chalk.dim("  First time? Open the link to create") +
        "\n" +
        chalk.dim("  your account and connect GitHub + Vercel.");

      const box = boxen(fullContent, {
        padding: 1,
        margin: { top: 1, bottom: 1, left: 1, right: 1 },
        borderStyle: "round",
        borderColor: "green",
      });
      console.log(box);
    });
  } else {
    content +=
      "\n" +
      chalk.dim("  First time? Open the link to create") +
      "\n" +
      chalk.dim("  your account and connect GitHub + Vercel.");

    const box = boxen(content, {
      padding: 1,
      margin: { top: 1, bottom: 1, left: 1, right: 1 },
      borderStyle: "round",
      borderColor: "green",
    });
    console.log(box);
  }
}
