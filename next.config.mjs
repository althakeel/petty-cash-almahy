/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ['mongodb'],
  allowedDevOrigins: ['127.0.0.1'],
};

export default nextConfig;
