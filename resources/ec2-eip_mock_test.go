package resources

import (
	"context"
	"errors"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/ec2"
	ec2types "github.com/aws/aws-sdk-go-v2/service/ec2/types"
	"github.com/aws/smithy-go"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_ec2v2"
)

func Test_Mock_EC2Address_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_ec2v2.NewMockEC2API(ctrl)

	mockSvc.EXPECT().DescribeAddresses(gomock.Any(), gomock.Any()).Return(&ec2.DescribeAddressesOutput{
		Addresses: []ec2types.Address{
			{
				AllocationId:       ptr.String("eipalloc-1"),
				PublicIp:           ptr.String("203.0.113.1"),
				NetworkBorderGroup: ptr.String("us-east-2"),
			},
			{
				AllocationId: ptr.String("eipalloc-2"),
				PublicIp:     ptr.String("203.0.113.2"),
			},
		},
	}, nil)

	lister := &EC2AddressLister{svc: mockSvc}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)
	a.Equal("203.0.113.1", resources[0].(*EC2Address).String())
	a.Equal("eipalloc-2", *resources[1].(*EC2Address).AllocationID)
}

func Test_Mock_EC2Address_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_ec2v2.NewMockEC2API(ctrl)

	r := &EC2Address{
		svc:                mockSvc,
		AllocationID:       ptr.String("eipalloc-1"),
		NetworkBorderGroup: ptr.String("us-east-2"),
	}

	mockSvc.EXPECT().ReleaseAddress(gomock.Any(), gomock.Eq(&ec2.ReleaseAddressInput{
		AllocationId:       r.AllocationID,
		NetworkBorderGroup: r.NetworkBorderGroup,
	})).Return(&ec2.ReleaseAddressOutput{}, nil)

	err := r.Remove(context.TODO())
	a.Nil(err)
}

func Test_Mock_EC2Address_Remove_PtrSet(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_ec2v2.NewMockEC2API(ctrl)

	r := &EC2Address{
		svc:          mockSvc,
		AllocationID: ptr.String("eipalloc-1"),
	}

	ptrSetErr := &smithy.GenericAPIError{
		Code:    "InvalidAddress.PtrSet",
		Message: "The address with allocation id [eipalloc-1] cannot be released because it has a PTR record set.",
	}

	gomock.InOrder(
		mockSvc.EXPECT().ReleaseAddress(gomock.Any(), gomock.Any()).Return(nil, ptrSetErr),
		mockSvc.EXPECT().ResetAddressAttribute(gomock.Any(), gomock.Eq(&ec2.ResetAddressAttributeInput{
			AllocationId: r.AllocationID,
			Attribute:    ec2types.AddressAttributeNameDomainName,
		})).Return(&ec2.ResetAddressAttributeOutput{}, nil),
	)

	err := r.Remove(context.TODO())
	a.ErrorIs(err, ptrSetErr, "the release error should be returned so the release is retried")
}

func Test_Mock_EC2Address_Remove_PtrSet_ResetFails(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_ec2v2.NewMockEC2API(ctrl)

	r := &EC2Address{
		svc:          mockSvc,
		AllocationID: ptr.String("eipalloc-1"),
	}

	resetErr := errors.New("access denied")

	mockSvc.EXPECT().ReleaseAddress(gomock.Any(), gomock.Any()).
		Return(nil, &smithy.GenericAPIError{Code: "InvalidAddress.PtrSet"})
	mockSvc.EXPECT().ResetAddressAttribute(gomock.Any(), gomock.Any()).Return(nil, resetErr)

	err := r.Remove(context.TODO())
	a.ErrorIs(err, resetErr)
}

func Test_Mock_EC2Address_Remove_OtherError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_ec2v2.NewMockEC2API(ctrl)

	r := &EC2Address{
		svc:          mockSvc,
		AllocationID: ptr.String("eipalloc-1"),
	}

	inUseErr := &smithy.GenericAPIError{Code: "InvalidIPAddress.InUse"}

	mockSvc.EXPECT().ReleaseAddress(gomock.Any(), gomock.Any()).Return(nil, inUseErr)

	err := r.Remove(context.TODO())
	a.ErrorIs(err, inUseErr)
}

func Test_Mock_EC2Address_Properties(t *testing.T) {
	a := assert.New(t)

	r := &EC2Address{
		AllocationID:       ptr.String("eipalloc-1"),
		PublicIP:           ptr.String("203.0.113.1"),
		NetworkBorderGroup: ptr.String("us-east-2"),
		Tags: []ec2types.Tag{
			{Key: ptr.String("eip-test-tag"), Value: ptr.String("eip-test-value")},
		},
	}

	props := r.Properties()
	a.Equal("eipalloc-1", props.Get("AllocationID"))
	a.Equal("203.0.113.1", props.Get("PublicIP"))
	a.Equal("us-east-2", props.Get("NetworkBorderGroup"))
	a.Equal("eip-test-value", props.Get("tag:eip-test-tag"))
	a.Equal("203.0.113.1", r.String())

	r.PublicIP = nil
	a.Equal("eipalloc-1", r.String())
}
