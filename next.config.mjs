/** @type {import('next').NextConfig} */
const nextConfig = {
  // The cleaned dataset is read with fs at runtime; make sure Vercel bundles it.
  outputFileTracingIncludes: {
    '/': ['./data/sales.json'],
    '/api/**/*': ['./data/sales.json'],
  },
};

export default nextConfig;
