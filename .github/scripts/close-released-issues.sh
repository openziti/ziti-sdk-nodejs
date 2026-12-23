#!/usr/bin/env bash
# Close the open issues linked to the PRs that a published release contains,
# with a "Fixed in <tag>" comment. In Actions, a table of every linked issue
# (its PRs, and whether it was closed) goes to the step summary.
#
# usage: close-released-issues.sh <tag>
# env:   GH_REPO  owner/name (required)
#        DRY_RUN  set to print what would be closed without changing anything
set -euo pipefail

tag=${1:?usage: $0 <tag>}
repo=${GH_REPO:?GH_REPO must be set to owner/name}
server=${GITHUB_SERVER_URL:-https://github.com}

# appends its arguments, one line each, to the step summary, when there is one
summary() {
  [[ -n ${GITHUB_STEP_SUMMARY:-} ]] || return 0
  printf '%s\n' "$@" >> "$GITHUB_STEP_SUMMARY"
}
summary "### Issues fixed in $tag" ""

release=$(gh release view "$tag" --repo "$repo" --json publishedAt,url)
published=$(jq -r .publishedAt <<<"$release")
url=$(jq -r .url <<<"$release")

prev=$(gh release list --repo "$repo" --exclude-drafts --exclude-pre-releases --limit 1000 \
         --json tagName,publishedAt |
       jq -r --arg p "$published" \
         '[.[] | select(.publishedAt < $p)] | sort_by(.publishedAt) | last | .tagName // empty')
if [[ -z $prev ]]; then
  echo "no previous release before $tag"
  summary "No release before $tag: no issues to close."
  exit 0
fi

shas=$(gh api --paginate "repos/$repo/compare/$prev...$tag" --jq '.commits[].sha')

# set -e is off inside $(...) and a loop's status is its last command's,
# so every gh call in a loop exits on failure itself
prs=$(for sha in $shas; do
        gh api "repos/$repo/commits/$sha/pulls" --jq '.[] | select(.merged_at != null) | .number' || exit 1
      done | sort -un)

# shellcheck disable=SC2016 # GraphQL variables, not shell
query='query($owner: String!, $name: String!, $pr: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $pr) {
      closingIssuesReferences(first: 50) {
        nodes { number state title repository { nameWithOwner } }
      }
    }
  }
}'

# every issue a PR links, with the PR
links=$(for pr in $prs; do
          gh api graphql -f query="$query" -f owner="${repo%/*}" -f name="${repo#*/}" -F pr="$pr" |
            jq -c --argjson pr "$pr" '.data.repository.pullRequest.closingIssuesReferences.nodes[] |
                                      {repo: .repository.nameWithOwner, number, state, title, pr: $pr}' || exit 1
        done)

# one tab-separated "<owner/name> <number> <state> <PRs, comma-separated> <title>" line per issue, by number
issues=$(jq -rs 'group_by([.repo, .number]) | sort_by(.[0].number, .[0].repo)[] |
                 [.[0].repo, .[0].number, .[0].state, ([.[].pr] | unique | map(tostring) | join(",")),
                  (.[0].title | gsub("[\t\n]"; " "))] | @tsv' <<<"$links")

count=$(wc -w <<<"$prs" | tr -d ' ')
echo "$tag: $count PRs since $prev"
plural=PRs; [[ $count == 1 ]] && plural=PR
if [[ -z $issues ]]; then
  summary "$count $plural since $prev. None of them links an issue."
else
  summary "$count $plural since $prev." "" "| Issue | Title | Fixed by | Result |" "|---|---|---|---|"
fi

while IFS=$'\t' read -r issue_repo number state pr_list title; do
  [[ -n $number ]] || continue
  if [[ $issue_repo != "$repo" ]]; then
    echo "#$number skip: other repo $issue_repo"
    result="left open: another repository"
  elif [[ $state != OPEN ]]; then
    echo "#$number skip: $state"
    result="already $(tr '[:upper:]' '[:lower:]' <<<"$state")"
  elif [[ -n ${DRY_RUN:-} ]]; then
    echo "#$number would close"
    result="would close"
  else
    gh issue close "$number" --repo "$repo" --reason completed --comment "Fixed in [$tag]($url)" </dev/null
    echo "#$number close"
    result=closed
  fi
  ref="#$number"; [[ $issue_repo != "$repo" ]] && ref="$issue_repo#$number"
  fixed_by=""
  for pr in ${pr_list//,/ }; do
    fixed_by+="${fixed_by:+, }[#$pr]($server/$repo/pull/$pr)"
  done
  summary "| [$ref]($server/$issue_repo/issues/$number) | ${title//|/\\|} | $fixed_by | $result |"
done <<<"$issues"
