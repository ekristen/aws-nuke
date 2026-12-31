package resources

import (
	"context"

	"github.com/aws/aws-sdk-go-v2/service/ec2"
)

// EC2API is the subset of the ec2 client surface used by the EC2 resources that accept it.
// Defining it as an interface lets the listers and resources be exercised with a gomock-generated fake.
type EC2API interface {
	DescribeAddresses(ctx context.Context, params *ec2.DescribeAddressesInput,
		optFns ...func(*ec2.Options)) (*ec2.DescribeAddressesOutput, error)
	ReleaseAddress(ctx context.Context, params *ec2.ReleaseAddressInput,
		optFns ...func(*ec2.Options)) (*ec2.ReleaseAddressOutput, error)
	ResetAddressAttribute(ctx context.Context, params *ec2.ResetAddressAttributeInput,
		optFns ...func(*ec2.Options)) (*ec2.ResetAddressAttributeOutput, error)
}
