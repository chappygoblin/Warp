use anyhow::{anyhow, Context};

use crate::providers::twitch::points::TwitchPoints;

/// `points-diag <channel-login> [--claim]`
///
/// Reads the stored redemptions session out of Credential Manager, prints the
/// raw points state Twitch returns for one channel, and with `--claim` sends the
/// same claim mutation the sweep sends. Read-only otherwise, and never prints a
/// token.
pub fn points_probe() -> anyhow::Result<()> {
    let mut login: Option<String> = None;
    let mut claim = false;
    for arg in std::env::args().skip(1) {
        match arg.as_str() {
            "--claim" => claim = true,
            other if other.starts_with("--") => return Err(anyhow!("unknown flag {other}")),
            other => login = Some(other.to_string()),
        }
    }
    let login = login.ok_or_else(|| anyhow!("usage: points-diag <channel-login> [--claim]"))?;

    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .context("tokio runtime")?;
    let out: anyhow::Result<()> = rt.block_on(async move {
        let http = reqwest::Client::builder().build()?;
        let points = TwitchPoints::new(http);
        match points.linked_login().await {
            Some(account) => println!("linked account: {account}"),
            None => {
                println!("linked account: none — link rewards in Warp Settings first");
                return Ok(());
            }
        }

        let probe = points.probe_bonus(&login, claim).await?;
        println!("{}", serde_json::to_string_pretty(&probe)?);
        println!();
        match (&probe.available_claim, probe.claimed) {
            (None, _) => println!(
                "verdict: Twitch is not offering a chest for {login}, so the sweep has nothing to claim.\n\
                 If `communityPoints` is null above, this channel has no points system or the session isn't linked."
            ),
            (Some(id), true) => println!(
                "verdict: claimed chest {id}; balance {:?} -> {:?}; session count is now {:?}.",
                probe.balance, probe.balance_after, probe.claimed_total
            ),
            (Some(id), false) => println!(
                "verdict: chest {id} was offered but the claim failed: {}",
                probe.claim_error.as_deref().unwrap_or("unknown")
            ),
        }
        Ok(())
    });
    out
}
