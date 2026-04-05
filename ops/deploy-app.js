#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const [, , appName, deployEnv, branchArg = '', versionArg = ''] = process.argv;

if (!appName || !deployEnv) {
  console.error('usage: node ops/deploy-app.js <app> <env> [branch] [version]');
  process.exit(1);
}

const rootDir = path.resolve(__dirname, '..');
const configPath = path.join(__dirname, 'deploy-targets.json');
const examplePath = path.join(__dirname, 'deploy-targets.example.json');

if (!fs.existsSync(configPath)) {
  console.error(`deploy target config not found: ${configPath}`);
  console.error(`create it from: ${examplePath}`);
  process.exit(1);
}

const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const appConfig = config[appName];
const target = appConfig?.[deployEnv];

if (!target) {
  console.error(`deploy target not configured for ${appName}/${deployEnv}`);
  process.exit(1);
}

const targetPath = target.path;
if (!targetPath || !fs.existsSync(targetPath)) {
  console.error(`deploy path not found: ${targetPath || '(empty)'}`);
  process.exit(1);
}

const branch = branchArg || target.branch || 'main';
const installCommand = target.install || '';
const buildCommand = target.build || '';
const restartCommand = target.restart || '';
const preDeployCommand = target.preDeploy || '';
const postDeployCommand = target.postDeploy || '';
const healthUrl = target.healthUrl || '';
const skipGit = Boolean(target.skipGit);
const healthRetries = Number(target.healthRetries || 10);
const healthDelayMs = Number(target.healthDelayMs || 1500);

function run(command, cwd) {
  if (!command) return '';
  return execSync(command, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env,
  }).trim();
}

function safeSummary(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

try {
  const steps = [];

  steps.push(`deploy target=${appName}/${deployEnv}`);
  steps.push(`path=${targetPath}`);
  if (!skipGit) steps.push(`branch=${branch}`);
  if (versionArg) steps.push(`version=${versionArg}`);

  if (!skipGit) {
    run('git fetch --all --prune', targetPath);
    run(`git checkout ${branch}`, targetPath);
    const pullOut = run(`git pull origin ${branch}`, targetPath);
    if (pullOut) steps.push(`git=${safeSummary(pullOut)}`);
  } else {
    steps.push('git=skipped');
  }

  if (preDeployCommand) {
    const preDeployOut = run(preDeployCommand, targetPath);
    if (preDeployOut) steps.push(`pre=${safeSummary(preDeployOut)}`);
  }

  if (installCommand) {
    const installOut = run(installCommand, targetPath);
    if (installOut) steps.push(`install=${safeSummary(installOut)}`);
  }

  if (buildCommand) {
    const buildOut = run(buildCommand, targetPath);
    if (buildOut) steps.push(`build=${safeSummary(buildOut)}`);
  }

  if (restartCommand) {
    const restartOut = run(restartCommand, targetPath);
    if (restartOut) steps.push(`restart=${safeSummary(restartOut)}`);
  }

  if (postDeployCommand) {
    const postDeployOut = run(postDeployCommand, targetPath);
    if (postDeployOut) steps.push(`post=${safeSummary(postDeployOut)}`);
  }

  if (healthUrl) {
    let lastHealthError = '';
    let healthOut = '';
    for (let attempt = 1; attempt <= healthRetries; attempt += 1) {
      try {
        healthOut = run(`curl -fsS ${healthUrl}`, targetPath);
        lastHealthError = '';
        break;
      } catch (error) {
        lastHealthError = safeSummary(error.stderr || error.message || String(error));
        if (attempt < healthRetries) sleep(healthDelayMs);
      }
    }
    if (lastHealthError) {
      throw new Error(`health check failed: ${lastHealthError}`);
    }
    steps.push(`health=ok ${safeSummary(healthOut) || healthUrl}`);
  }

  console.log(`deploy ok | ${steps.join(' | ')}`);
} catch (error) {
  const stderr = safeSummary(error.stderr || error.message || String(error));
  console.error(`deploy failed | target=${appName}/${deployEnv} | ${stderr}`);
  process.exit(1);
}
